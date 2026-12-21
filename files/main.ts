import { refuseRoot } from "./identity"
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

// Root could read, chown or delete any file on the storage, so the service
// runs only as the storage's own user, init included.
refuseRoot(process.getuid?.())

// "node files.mjs init" once, by hand, on the mounted storage.
if (process.argv[2] === "init") {
  await new DirectoryStorage(need("FILES_ROOT")).init()
  process.exit(0)
}

// The service cannot see how its mount is encrypted, so the operator says it:
// `volume` (an encrypted disk or share) or `none-accepted` (an explicit choice).
// See docs/encryption-at-rest.md.
const encryption = process.env.FILES_STORAGE_ENCRYPTION
if (encryption !== "volume" && encryption !== "none-accepted")
  throw new Error(
    "FILES_STORAGE_ENCRYPTION must be volume or none-accepted (see docs/encryption-at-rest.md)"
  )
console.log(JSON.stringify({ event: "storage-encryption", value: encryption }))

// The host checks the network path to the storage (files/hop-check.sh) and
// writes the result here; the service runs only while it passed. "none" is
// for storage on the machine's own disk, never for a network mount.
const hopFile = need("FILES_HOP_FILE")

// The most this service ever holds, in TiB, the same number as the portal's,
// which counts first: this one holds even if the portal is wrong.
const totalTib = Number(need("FILES_TOTAL_TIB"))
if (!(totalTib > 0)) throw new Error("FILES_TOTAL_TIB is not a number above 0")

const storage = new DirectoryStorage(need("FILES_ROOT"), totalTib * 1024 ** 4)
const { server, start, stop } = createFileService({
  storage,
  keys: parseKeys(process.env.FILES_KEYS),
  url: need("FILES_URL").replace(/\/+$/, ""),
  portalOrigin: new URL(need("FILES_PORTAL_ORIGIN")).origin,
  receiptsUrl: need("FILES_RECEIPTS_URL"),
  // The network drive is on once this is set (issue 720).
  driveUrl: process.env.FILES_DRIVE_URL || null,
  checkEvery: Number(process.env.FILES_CHECK_MS) || undefined,
  cutAfter: Number(process.env.FILES_CUT_MS) || undefined,
  hopFile: hopFile === "none" ? null : hopFile,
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
