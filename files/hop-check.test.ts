import { beforeEach, describe, expect, test } from "bun:test"
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

// hop-check.sh with a fake mountinfo and a fake traceroute: CI has neither
// an NFS mount nor a path worth tracing.

const SCRIPT = join(import.meta.dir, "hop-check.sh")
const SERVER = "192.0.2.5"
const HOPS = "10.1.0.1,172.16.0.1,192.168.0.1"

let dir: string
let state: string

const mountinfo = (fstype = "nfs4", mount = "/srv/files") =>
  `36 25 0:50 / ${mount} rw,relatime shared:1 - ${fstype} ${SERVER}:/export rw,vers=4.1,hard,addr=${SERVER}\n`

/** A traceroute that answers with these hops, then the server. */
async function fake(hops: string[], end = SERVER) {
  const lines = [
    `traceroute to ${SERVER} (${SERVER}), 16 hops max, 60 byte packets`,
    ...[...hops, end].map((h, i) => ` ${i + 1}  ${h}  0.4 ms`),
  ]
  const path = join(dir, "traceroute")
  await writeFile(path, `#!/bin/sh\ncat <<'EOF'\n${lines.join("\n")}\nEOF\n`)
  await chmod(path, 0o755)
}

function run(env: Record<string, string> = {}) {
  return Bun.spawnSync(["bash", SCRIPT], {
    env: {
      PATH: process.env.PATH,
      FILES_STORAGE: "/srv/files",
      FILES_HOPS: HOPS,
      FILES_HOP_STATE: state,
      MOUNTINFO: join(dir, "mountinfo"),
      TRACEROUTE: join(dir, "traceroute"),
      PAUSE: "0",
      ...env,
    },
  })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "hop-check-"))
  state = join(dir, "state")
  await writeFile(join(dir, "mountinfo"), mountinfo())
})

describe("hop-check.sh", () => {
  test("passes and writes ok when the path is as recorded", async () => {
    await fake(HOPS.split(","))
    const result = run()
    expect(result.exitCode).toBe(0)
    expect(await readFile(state, "utf8")).toMatch(
      new RegExp(`^ok \\d+ ${HOPS}\\n$`)
    )
  })

  const cases: [string, string[], string, string][] = [
    [
      "a public hop",
      ["10.1.0.1", "140.113.0.1", "192.168.0.1"],
      SERVER,
      "not a private address",
    ],
    ["one more hop", [...HOPS.split(","), "10.9.9.9"], SERVER, "the hops are"],
    ["one hop fewer", HOPS.split(",").slice(1), SERVER, "the hops are"],
    [
      "a hop that does not answer",
      ["10.1.0.1", "*", "192.168.0.1"],
      SERVER,
      "not a private address",
    ],
    ["no answer from the server", HOPS.split(","), "*", "did not reach"],
  ]
  for (const [name, hops, end, reason] of cases)
    test(`fails closed on ${name}`, async () => {
      await fake(hops, end)
      const result = run()
      expect(result.exitCode).toBe(1)
      const written = await readFile(state, "utf8")
      expect(written).toStartWith("fail ")
      expect(written).toContain(reason)
    })

  test("a failure replaces an earlier pass", async () => {
    await fake(HOPS.split(","))
    expect(run().exitCode).toBe(0)
    await fake(["10.1.0.1"])
    expect(run().exitCode).toBe(1)
    expect(await readFile(state, "utf8")).toStartWith("fail ")
  })

  test("fails when the storage is not an NFS mount", async () => {
    await fake(HOPS.split(","))
    await writeFile(join(dir, "mountinfo"), mountinfo("ext4"))
    expect(run().exitCode).toBe(1)
    expect(await readFile(state, "utf8")).toContain("not NFS")
  })

  test("fails when nothing is mounted there", async () => {
    await fake(HOPS.split(","))
    await writeFile(join(dir, "mountinfo"), mountinfo("nfs4", "/elsewhere"))
    expect(run().exitCode).toBe(1)
    expect(await readFile(state, "utf8")).toContain("not a mount point")
  })
})
