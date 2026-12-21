import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"

// files/compose.yaml is deployed by hand, so what it says is the procedure.

const compose = readFile(join(import.meta.dir, "compose.yaml"), "utf8")

describe("compose", () => {
  test("drops every capability and blocks new privileges", async () => {
    const text = await compose
    expect(text).toMatch(/cap_drop:\n\s+- ALL\n/)
    expect(text).toMatch(/security_opt:\n\s+- no-new-privileges:true\n/)
  })

  test("every deploy command pulls, so a cached tag is not reused", async () => {
    const deploys = (await compose)
      .split("\n")
      .filter((line) => line.includes("docker compose up"))
    expect(deploys.length).toBeGreaterThan(0)
    for (const line of deploys) expect(line).toContain("--pull always")
  })

  test("the patch procedure checks the running image digest", async () => {
    const text = await compose
    expect(text).toContain("RepoDigests")
    expect(text).toContain("docker compose ps -q files")
  })
})
