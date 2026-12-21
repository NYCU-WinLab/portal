// Keeps pages and MCP in step. Every action in lib/actions must be in the
// registry (MCP builds its tools from it), each must be well-formed, and
// only lib/actions, lib/auth and lib/db may touch the database, so nothing
// reaches it around an action.
import { readdir, readFile } from "node:fs/promises"
import { join, relative, resolve } from "node:path"
import ts from "typescript"

import { contractOutput, rootIsObject, servedOutput } from "@/lib/mcp/output"
import { defined } from "@/lib/actions/define"
import { cardActions } from "@/lib/actions/cards"
import { actionGroups, actions } from "@/lib/actions/registry"
import { cardKinds } from "@/lib/chat/refs"

const problems: string[] = []
const root = process.cwd()
const sourceFile = /\.[cm]?[jt]sx?$/

async function* sources(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) {
      // .well-known holds routes; every other dot folder is tooling.
      if (entry.name !== ".well-known") continue
    }
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(path)
    else if (sourceFile.test(entry.name) && !entry.name.endsWith(".d.ts"))
      yield relative(root, path)
  }
}

// Load every action module, subfolders too, so defineAction records its name.
for await (const path of sources("lib/actions")) {
  if (/\.test\.[jt]sx?$/.test(path)) continue
  if (path === "lib/actions/define.ts" || path === "lib/actions/registry.ts")
    continue
  await import(resolve(root, path))
}

const registered = new Set(actions.map((action) => action.name))
for (const name of defined) {
  if (!registered.has(name))
    problems.push(`${name}: not in lib/actions/registry.ts`)
}
if (registered.size !== actions.length) problems.push("duplicate action names")

for (const action of actions) {
  if (!/^[a-z][a-z0-9_]*$/.test(action.name))
    problems.push(`${action.name}: name must be snake_case`)
  if (!/\p{Script=Han}/u.test(action.title))
    problems.push(`${action.name}: title must be Chinese, as members call it`)
  if (action.description.length < 40)
    problems.push(`${action.name}: description too short for an agent`)
  if (
    action.mcpExcludedBecause !== undefined &&
    !action.mcpExcludedBecause.trim()
  )
    problems.push(`${action.name}: mcpExcludedBecause needs a reason`)
}

// A tool that needs a confirm (issue 793) is a write that can hurt, and its
// dry run answers with a preview object, which the output schema must allow.
for (const action of actions) {
  if (!action.confirm) continue
  if (action.kind !== "mutation" || action.additive)
    problems.push(`${action.name}: confirm is for a destructive mutation`)
  const output = contractOutput(action.name)
  if (output && !rootIsObject(output))
    problems.push(`${action.name}: confirm needs an object output`)
}
// Deleting for good always asks first over MCP.
for (const action of actions)
  if (
    action.kind === "mutation" &&
    /^(delete|purge|forget)_/.test(action.name) &&
    !action.confirm
  )
    problems.push(`${action.name}: a delete needs confirm: true`)

// A card in chat (issue 662) is pressed by whoever scrolls past it, so its
// buttons may only add the presser's own record or set the same state again,
// and never what the whole lab hears.
const heard = new Set<string>(
  actionGroups
    .filter(({ app }) => app === "music" || app === "door")
    .flatMap(({ actions }) => actions.map((a) => a.name))
)
const byName = new Map(actions.map((action) => [action.name, action]))
for (const kind of cardKinds) {
  const drawn = actions.filter((a) => a.card?.kind === kind)
  if (drawn.length !== 1)
    problems.push(`${kind}: ${drawn.length} actions draw this card, not 1`)
}
for (const action of actions) {
  if (!action.card) continue
  if (!cardActions().includes(action))
    problems.push(`${action.name}: its card is not in lib/actions/cards.ts`)
  if (action.kind !== "query")
    problems.push(`${action.name}: only a query can draw a card`)
  for (const name of action.card.buttons ?? []) {
    const button = byName.get(name)
    if (!button) problems.push(`${action.name}: no card button ${name}`)
    else if (!button.additive && !button.idempotent)
      problems.push(
        `${action.name}: card button ${name} is neither additive nor idempotent`
      )
    else if (heard.has(name))
      problems.push(`${action.name}: the whole lab hears card button ${name}`)
  }
}

// MCP serves an outputSchema for every tool, read from contract/mcp-outputs.json
// (bun run api:contract writes it).
for (const action of actions)
  if (!action.mcpExcludedBecause && !servedOutput(action.name))
    problems.push(
      `${action.name}: no output schema in contract/mcp-outputs.json (run bun run api:contract)`
    )

// Who may import what. The database is lib/db; the Better Auth instance
// (lib/auth/index.ts) also reaches it, through auth.api and
// auth.$context.adapter, so only the routes that mount it may hold it.
const inside = (path: string, dirs: string[]) =>
  dirs.some((dir) => path === dir || path.startsWith(`${dir}/`))
const owners = ["lib/actions", "lib/auth", "lib/db"]
const authMounts = ["app/api/auth", "app/.well-known", "app/mcp", "app/sign-in"]
// The checkers load action modules by computed path on purpose.
const skipped = ["scripts/check-actions.ts", "scripts/check-tokens.ts"]

const config = ts.parseJsonConfigFileContent(
  ts.readConfigFile("tsconfig.json", ts.sys.readFile).config,
  ts.sys,
  root
)
const host = ts.createCompilerHost(config.options)
const target = (specifier: string, from: string) => {
  const resolved = ts.resolveModuleName(
    specifier,
    resolve(root, from),
    config.options,
    host
  ).resolvedModule
  return resolved ? relative(root, resolved.resolvedFileName) : undefined
}

// Every way a file can name another module: import and export ... from,
// import x = require(), import(), require(), import type.
function specifiers(file: ts.SourceFile) {
  const found: { text?: string; node: ts.Node }[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier
    ) {
      found.push({
        text: (node.moduleSpecifier as ts.StringLiteral).text,
        node,
      })
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      const expression = node.moduleReference.expression
      found.push({
        text: ts.isStringLiteralLike(expression) ? expression.text : undefined,
        node,
      })
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require"))
    ) {
      const [argument] = node.arguments
      found.push({
        text:
          argument && ts.isStringLiteralLike(argument)
            ? argument.text
            : undefined,
        node,
      })
    } else if (ts.isImportTypeNode(node)) {
      const literal = ts.isLiteralTypeNode(node.argument)
        ? node.argument.literal
        : undefined
      found.push({
        text: literal && ts.isStringLiteral(literal) ? literal.text : undefined,
        node,
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

function contextReads(file: ts.SourceFile) {
  const found: ts.Node[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isPropertyAccessExpression(node) && node.name.text === "$context") ||
      (ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === "$context")
    )
      found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

for await (const path of sources(".")) {
  if (inside(path, owners) || skipped.includes(path)) continue
  const file = ts.createSourceFile(
    path,
    await readFile(path, "utf8"),
    ts.ScriptTarget.Latest,
    true
  )
  const at = (node: ts.Node) =>
    `${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  for (const { text, node } of specifiers(file)) {
    if (text === undefined) {
      problems.push(`${at(node)}: import with a computed path`)
      continue
    }
    const to = target(text, path)
    if (to && inside(to, ["lib/db"]))
      problems.push(`${at(node)}: reads the database outside lib/actions`)
    else if (
      to === "lib/auth/index.ts" &&
      !inside(path, authMounts) &&
      !inside(path, owners)
    )
      problems.push(
        `${at(node)}: the auth instance is only for the routes that mount it; use lib/auth/session or an action`
      )
  }
  for (const node of contextReads(file))
    problems.push(`${at(node)}: auth.$context reaches the database`)
}

if (problems.length) {
  for (const problem of problems) console.error(problem)
  process.exit(1)
}
console.log(`${actions.length} actions, all on MCP or excused`)
