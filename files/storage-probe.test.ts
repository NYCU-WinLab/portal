import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import * as fs from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

// A storage server that holds create and truncate (issue 818) but takes
// writes to a file that is already there.
const real = { ...fs }
let held = 0
mock.module("node:fs/promises", () => ({
  ...real,
  open: (path: string, flags?: string, mode?: number) => {
    if (String(path).endsWith(".probe") && flags !== "r+") {
      held += 1
      return new Promise(() => {})
    }
    return real.open(path, flags, mode)
  },
}))

const { DirectoryStorage } = await import("./storage")

let root: string
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "files-probe-"))
})
afterAll(() => rm(root, { recursive: true, force: true }))

test("the probe overwrites in place, so a held create or truncate does not stop it", async () => {
  const storage = new DirectoryStorage(root)
  await storage.init()
  const probe = join(root, ".probe")
  await writeFile(probe, "x".repeat(40))
  const before = await stat(probe)

  await storage.check()
  await storage.check()
  expect(held).toBe(0)
  const after = await stat(probe)
  expect(after.ino).toBe(before.ino)
  expect(after.size).toBe(40)
  expect((await readFile(probe, "utf8")).slice(0, 16)).toMatch(/^\d{16}$/)
})
