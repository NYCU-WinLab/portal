import { createFileService } from "./server"
import { DirectoryStorage } from "./storage"
import { parseKeys } from "./ticket"

// The process in the container. Every setting is required: a service that
// starts half configured is worse than one that does not start.
const need = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

// "node files.mjs init" once, by hand, on the mounted storage.
if (process.argv[2] === "init") {
  await new DirectoryStorage(need("FILES_ROOT")).init()
  process.exit(0)
}

// The most this service ever holds, the same number as the portal's, which
// counts first: this one holds even if the portal is wrong.
const totalTb = Number(need("FILES_TOTAL_TB"))
if (!(totalTb > 0)) throw new Error("FILES_TOTAL_TB is not a number above 0")

const storage = new DirectoryStorage(need("FILES_ROOT"), totalTb * 1e12)
const { server, start, stop } = createFileService({
  storage,
  keys: parseKeys(process.env.FILES_KEYS),
  url: need("FILES_URL").replace(/\/+$/, ""),
  portalOrigin: new URL(need("FILES_PORTAL_ORIGIN")).origin,
  receiptsUrl: need("FILES_RECEIPTS_URL"),
  checkEvery: Number(process.env.FILES_CHECK_MS) || undefined,
})
server.listen(Number(process.env.PORT ?? 8080), () => {
  console.log(JSON.stringify({ event: "listening" }))
  start()
})

// Stop taking requests and cut the open ones: an upload continues from its
// last byte when the new process is up.
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    stop()
    server.close(() => process.exit(0))
    setTimeout(() => server.closeAllConnections(), 1000)
  })
