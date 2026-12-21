import { randomUUID } from "node:crypto"
import { Readable } from "node:stream"

import {
  type DavBackend,
  type DavEntry,
  DavError,
  type DavSession,
} from "./dav"

// A drive kept in memory, for the protocol tests and for trying a client
// against dav.ts alone. It follows the cloud's rules: one name per folder
// whatever its case, and what is removed goes to a trash.

type Node = DavEntry & { data?: Buffer; children?: Map<string, Node> }

const folder = (name: string): Node => ({
  name,
  kind: "folder",
  size: 0,
  modified: new Date(),
  created: new Date(),
  etag: randomUUID(),
  children: new Map(),
})

export class MemoryDrive implements DavBackend {
  root = folder("")
  trash: Node[] = []

  constructor(
    private users: Record<string, string>,
    private capacity = 1024 ** 3
  ) {}

  async signIn(user: string, password: string) {
    return this.users[user] === password ? this.session() : null
  }

  private used(node = this.root): number {
    if (node.kind === "file") return node.size
    let sum = 0
    for (const child of node.children!.values()) sum += this.used(child)
    return sum
  }

  private find(path: string[]) {
    let node: Node | undefined = this.root
    for (const name of path) node = node?.children?.get(name.toLowerCase())
    return node ?? null
  }

  private parent(path: string[]) {
    const parent = this.find(path.slice(0, -1))
    if (!parent || parent.kind !== "folder") throw new DavError(409)
    return parent
  }

  private session(): DavSession {
    const view = (node: Node): DavEntry => ({
      name: node.name,
      kind: node.kind,
      size: node.size,
      modified: node.modified,
      created: node.created,
      etag: node.etag,
    })
    const put = (path: string[], node: Node) => {
      const parent = this.parent(path)
      const key = path.at(-1)!.toLowerCase()
      const before = parent.children!.get(key)
      if (before) this.trash.push(before)
      parent.children!.set(key, node)
      parent.modified = new Date()
      return { created: !before }
    }
    const clone = (node: Node, name: string): Node => ({
      ...node,
      name,
      etag: randomUUID(),
      children: node.children
        ? new Map([...node.children].map(([k, v]) => [k, clone(v, v.name)]))
        : undefined,
    })
    return {
      stat: async (path) => {
        const node = this.find(path)
        return node ? view(node) : null
      },
      list: async (path) => {
        const node = this.find(path)
        if (!node || node.kind !== "folder") throw new DavError(404)
        return [...node.children!.values()].map(view)
      },
      quota: async () => {
        const used = this.used()
        return { used, available: Math.max(0, this.capacity - used) }
      },
      read: async (path, range) => {
        const node = this.find(path)
        if (!node?.data) throw new DavError(404)
        return Readable.from([
          range ? node.data.subarray(range.start, range.end + 1) : node.data,
        ])
      },
      write: async (path, size, body) => {
        if (!path.length) throw new DavError(405)
        const parent = this.parent(path)
        const before = parent.children!.get(path.at(-1)!.toLowerCase())
        if (before?.kind === "folder") throw new DavError(405)
        if (this.used() - (before?.size ?? 0) + size > this.capacity)
          throw new DavError(507)
        const parts: Buffer[] = []
        for await (const part of body as AsyncIterable<Buffer>) parts.push(part)
        const data = Buffer.concat(parts)
        if (data.length !== size) throw new DavError(400, "Short body\n")
        const now = new Date()
        return put(path, {
          name: path.at(-1)!,
          kind: "file",
          size,
          data,
          modified: now,
          created: before?.created ?? now,
          etag: randomUUID(),
        })
      },
      mkcol: async (path) => {
        if (!path.length || this.find(path)) throw new DavError(405)
        put(path, folder(path.at(-1)!))
      },
      remove: async (path) => {
        const node = this.find(path)
        if (!path.length || !node) throw new DavError(404)
        const parent = this.parent(path)
        parent.children!.delete(path.at(-1)!.toLowerCase())
        this.trash.push(node)
      },
      move: async (from, to, overwrite) => {
        const node = this.find(from)
        if (!from.length || !node) throw new DavError(404)
        if (
          to
            .join("/")
            .toLowerCase()
            .startsWith(from.join("/").toLowerCase() + "/")
        )
          throw new DavError(403)
        const there = this.find(to)
        const self = there === node
        if (there && !self && !overwrite) throw new DavError(412)
        this.parent(from).children!.delete(from.at(-1)!.toLowerCase())
        node.name = to.at(-1)!
        if (self) {
          this.parent(to).children!.set(to.at(-1)!.toLowerCase(), node)
          return { created: false }
        }
        return put(to, node)
      },
      copy: async (from, to, overwrite) => {
        const node = this.find(from)
        if (!from.length || !node) throw new DavError(404)
        if (this.find(to) && !overwrite) throw new DavError(412)
        return put(to, clone(node, to.at(-1)!))
      },
    }
  }
}
