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

const storage = new DirectoryStorage(need("FILES_ROOT"))
await storage.prepare()
const { server, receipts } = createFileService({
  storage,
  keys: parseKeys(process.env.FILES_KEYS),
  url: need("FILES_URL").replace(/\/+$/, ""),
  portalOrigin: new URL(need("FILES_PORTAL_ORIGIN")).origin,
  receiptsUrl: need("FILES_RECEIPTS_URL"),
})
server.listen(Number(process.env.PORT ?? 8080), () => {
  console.log(JSON.stringify({ event: "listening" }))
  receipts.start()
})

// Stop taking requests and cut the open ones: an upload continues from its
// last byte when the new process is up.
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    receipts.stop()
    server.close(() => process.exit(0))
    setTimeout(() => server.closeAllConnections(), 1000)
  })
