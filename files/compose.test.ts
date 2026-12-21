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

  test("docker compose commands get FILES_VERSION from an export, never inline", async () => {
    // compose.yaml requires FILES_VERSION, so a command that sets it only for
    // itself leaves every later docker compose command (ps, run) failing on
    // interpolation. Each block of commands must export it before its first
    // docker compose command.
    const lines = (await compose)
      .split("\n")
      .filter((line) => line.startsWith("#"))
      .map((line) => line.replace(/^#\s*/, ""))
    const commands = lines.filter((line) => line.includes("docker compose"))
    expect(commands.length).toBeGreaterThan(1)
    for (const line of commands) expect(line).not.toMatch(/FILES_VERSION=/)
    for (const [i, line] of lines.entries()) {
      if (!line.startsWith("docker compose up")) continue
      const before = lines.slice(0, i).reverse()
      const exported = before.findIndex((l) =>
        /^export FILES_VERSION=\S+$/.test(l)
      )
      expect(exported).toBeGreaterThanOrEqual(0)
    }
    const firstCompose = lines.findIndex((l) => l.includes("docker compose"))
    const firstExport = lines.findIndex((l) =>
      l.startsWith("export FILES_VERSION=")
    )
    expect(firstExport).toBeGreaterThanOrEqual(0)
    expect(firstExport).toBeLessThan(firstCompose)
  })

  test("the patch procedure checks the running image digest", async () => {
    const text = await compose
    expect(text).toContain("RepoDigests")
    expect(text).toContain("docker compose ps -q files")
  })
})

describe("compose encryption statement", () => {
  test("requires FILES_STORAGE_ENCRYPTION and points to the docs", async () => {
    const text = await compose
    expect(text).toContain(
      "${FILES_STORAGE_ENCRYPTION:?set FILES_STORAGE_ENCRYPTION}"
    )
    expect(text).toContain("docs/encryption-at-rest.md")
  })
})

describe("compose hop check", () => {
  test("requires the host's check directory and mounts it read only", async () => {
    const text = await compose
    expect(text).toContain("${FILES_HOP_DIR:?set FILES_HOP_DIR}")
    expect(text).toContain("FILES_HOP_FILE: /hop/state")
    expect(text).toMatch(/target: \/hop\n\s+read_only: true/)
  })
})

describe("compose storage", () => {
  test("Docker mounts the storage for this container only", async () => {
    const text = await compose
    expect(text).toContain("- storage:/storage")
    expect(text).not.toContain("propagation: rslave")
    for (const name of ["TYPE", "OPTIONS", "DEVICE"])
      expect(text).toContain(
        `\${FILES_STORAGE_${name}:?set FILES_STORAGE_${name}}`
      )
  })

  test("requires FILES_USER instead of a default", async () => {
    expect(await compose).toContain("user: ${FILES_USER:?set FILES_USER}")
  })
})
