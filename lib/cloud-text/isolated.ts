import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"

import type { TextKind } from "@/lib/cloud-text/extract"
import { MAX_TEXT_CHARS } from "@/lib/cloud-text/extract"

// Runs the text worker (scripts/text-worker.ts) on one file with a wall-clock
// and a heap limit, and kills it and pdftotext under it past the time limit.
// The heap limit (--max-old-space-size) covers only the worker's Node heap;
// pdftotext has its own address-space limit (prlimit, in extract.ts). The
// child gets no environment (no database URL, no secrets), only the bytes.
// Like the PDF worker (lib/pdf-sign/isolated.ts), but the bytes go raw on
// stdin, and its stderr is never logged: it could quote the file.

export const TEXT_TIME_LIMIT_MS = 30_000
const HEAP_LIMIT_MB = 512

export type TextResult = {
  state: "indexed" | "no_text" | "timeout" | "failed"
  text: string
}

function command() {
  // The image ships the bundled worker next to server.js; elsewhere (dev,
  // the sandbox) Bun runs the source.
  const bundled = join(process.cwd(), "text-worker.mjs")
  if (existsSync(bundled))
    return {
      file: process.execPath,
      args: [`--max-old-space-size=${HEAP_LIMIT_MB}`, bundled],
    }
  return { file: "bun", args: [join(process.cwd(), "scripts/text-worker.ts")] }
}

export function extractIsolated(
  kind: TextKind,
  data: Uint8Array,
  timeLimitMs = TEXT_TIME_LIMIT_MS
): Promise<TextResult> {
  const { file, args } = command()
  // JSON of the longest text kept, every character escaped, and a margin.
  const outputLimit = MAX_TEXT_CHARS * 6 + 1024
  return new Promise((resolve) => {
    const child = spawn(file, [...args, kind], {
      env: { PATH: process.env.PATH ?? "", NODE_ENV: "production" },
      stdio: ["pipe", "pipe", "ignore"],
      // Its own process group, so a kill takes pdftotext too.
      detached: true,
    })
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL")
      } catch {
        child.kill("SIGKILL")
      }
    }
    const out: Buffer[] = []
    let size = 0
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, timeLimitMs)
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > outputLimit) kill()
      else out.push(chunk)
    })
    child.on("error", () => {
      clearTimeout(timer)
      resolve({ state: "failed", text: "" })
    })
    child.on("close", () => {
      clearTimeout(timer)
      if (timedOut) return resolve({ state: "timeout", text: "" })
      try {
        const answer = JSON.parse(Buffer.concat(out).toString("utf8"))
        resolve(
          ["indexed", "no_text", "failed"].includes(answer?.state) &&
            typeof answer.text === "string"
            ? answer
            : { state: "failed", text: "" }
        )
      } catch {
        resolve({ state: "failed", text: "" })
      }
    })
    child.stdin.on("error", () => {})
    child.stdin.end(data)
  })
}
