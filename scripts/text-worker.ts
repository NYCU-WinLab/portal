// The text worker: reads one cloud file's bytes on stdin, its kind in argv,
// writes { state, text } as JSON on stdout, exits. Spawned per file by
// lib/cloud-text/isolated.ts (as `node text-worker.mjs` in the image), so a
// file that makes a parser spin or balloon costs this process, never the
// web server. It prints nothing else: no piece of the file reaches a log.
import { extractText, type TextKind } from "@/lib/cloud-text/extract"

const kind = process.argv[2] as TextKind
const chunks: Buffer[] = []
for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
let answer: string
try {
  answer = JSON.stringify(await extractText(kind, Buffer.concat(chunks)))
} catch {
  answer = JSON.stringify({ state: "failed", text: "" })
}
process.stdout.write(answer, () => process.exit(0))
