import { afterEach, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { createWriteStream } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { once } from "node:events"
import { zip, zipStream, type ZipEntry } from "./zip"

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true })))
})

async function temp() {
  const dir = await mkdtemp(join(tmpdir(), "zip-test-"))
  dirs.push(dir)
  return dir
}

async function write(path: string, entries: Iterable<ZipEntry>) {
  const out = createWriteStream(path)
  for await (const chunk of zip(entries)) {
    if (!out.write(chunk)) await once(out, "drain")
  }
  out.end()
  await once(out, "finish")
}

function unzip(args: string[]) {
  const r = spawnSync("unzip", args, { encoding: "buffer", maxBuffer: 1 << 28 })
  expect(r.stderr.toString()).toBe("")
  expect(r.status).toBe(0)
  return r.stdout
}

test("round trips through a real unzip", async () => {
  const dir = await temp()
  const path = join(dir, "a.zip")
  const big = Buffer.alloc(300_000, "abc")
  await write(path, [
    { name: "hello.txt", data: [Buffer.from("hello "), Buffer.from("world")] },
    { name: "folder/big.bin", data: [big.subarray(0, 1), big.subarray(1)] },
    { name: "empty", data: [] },
  ])
  expect(unzip(["-p", path, "hello.txt"]).toString()).toBe("hello world")
  expect(unzip(["-p", path, "folder/big.bin"]).equals(big)).toBe(true)
  expect(unzip(["-p", path, "empty"]).length).toBe(0)
  unzip(["-t", path])
})

test("keeps unicode names", async () => {
  const dir = await temp()
  const path = join(dir, "u.zip")
  await write(path, [
    { name: "報告/期末 🎓.txt", data: [Buffer.from("x")] },
    { name: "é.txt", data: [Buffer.from("y")] },
  ])
  const out = spawnSync("unzip", ["-d", join(dir, "out"), path], {
    env: { ...process.env, LC_ALL: "C.UTF-8" },
  })
  expect(out.status).toBe(0)
  expect(await readFile(join(dir, "out", "報告", "期末 🎓.txt"), "utf8")).toBe(
    "x"
  )
  expect(await readFile(join(dir, "out", "é.txt"), "utf8")).toBe("y")
})

test("takes async entries and data, and streams as a web stream", async () => {
  async function* entries() {
    yield {
      name: "a.txt",
      data: (async function* () {
        yield Buffer.from("one")
        yield Buffer.from("two")
      })(),
    }
  }
  const dir = await temp()
  const path = join(dir, "s.zip")
  await writeFile(
    path,
    Buffer.from(await new Response(zipStream(entries())).arrayBuffer())
  )
  expect(unzip(["-p", path, "a.txt"]).toString()).toBe("onetwo")
})

test("refuses a name that is not UTF-8", async () => {
  const run = async () => {
    for await (const _ of zip([{ name: "\ud800", data: [] }])) void _
  }
  expect(run()).rejects.toThrow("UTF-8")
})

test("a file over 4 GiB uses zip64 headers", async () => {
  const dir = await temp()
  const path = join(dir, "huge.zip")
  const chunk = Buffer.alloc(16 * 1024 * 1024, 7)
  const count = 260 // 4.06 GiB
  const total = chunk.length * count
  expect(total).toBeGreaterThan(2 ** 32)
  await write(path, [
    { name: "before.txt", data: [Buffer.from("hi")] },
    {
      name: "huge.bin",
      data: (function* () {
        for (let i = 0; i < count; i++) yield chunk
      })(),
    },
    { name: "after.txt", data: [Buffer.from("bye")] },
  ])
  const list = spawnSync("zipinfo", ["-l", path], { encoding: "utf8" }).stdout
  expect(list).toContain(String(total))
  expect(list).toContain("3 files")
  unzip(["-t", path])
  expect(unzip(["-p", path, "after.txt"]).toString()).toBe("bye")
}, 300_000)
