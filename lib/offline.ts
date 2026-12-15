// What this device keeps for reading chat without a network (issue 518): the
// channels the member opened last, and messages waiting to be sent. It lives
// in IndexedDB, belongs to one member, and goes when they sign out or someone
// else signs in. The service worker never sees it.
export type OfflineMessage = {
  id: string
  author: {
    name: string
    original?: string | null
    image: string | null
    agent?: { owner: string }
  }
  title: string | null
  body: string
  at: string
}

export type OfflineChannel = {
  id: string
  title: string
  placeholder: string
  canSend: boolean
  messages: OfflineMessage[]
  savedAt: number
}

export type Waiting = {
  /** client_ref: sending twice makes one message. */
  ref: string
  channelId: string
  thread?: string
  title?: string
  body: string
  at: string
}

const CHANNELS = 20
const MESSAGES = 50
/** Fired on window when the waiting messages change. */
export const WAITING_CHANGED = "portal:waiting"

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const open = () => {
  const request = indexedDB.open("portal-offline", 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore("owner")
    request.result.createObjectStore("channels", { keyPath: "id" })
    request.result.createObjectStore("waiting", { keyPath: "ref" })
  }
  return done(request)
}

const STORES = ["owner", "channels", "waiting"]

async function change(run: (tx: IDBTransaction) => Promise<void> | void) {
  const db = await open()
  try {
    const tx = db.transaction(STORES, "readwrite")
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = tx.onerror = () => reject(tx.error)
    })
    await run(tx)
    await finished
  } finally {
    db.close()
  }
}

/** Empties everything unless it is this member's already. Every write does
 * it first, so two members' data never sit side by side. */
async function own(tx: IDBTransaction, userId: string) {
  const owner = tx.objectStore("owner")
  if ((await done(owner.get("id"))) === userId) return
  for (const name of STORES) tx.objectStore(name).clear()
  owner.put(userId, "id")
}

export const claim = (userId: string) => change((tx) => own(tx, userId))

export const wipe = () =>
  change((tx) => {
    for (const name of STORES) tx.objectStore(name).clear()
  })

export const keepChannel = (
  userId: string,
  channel: Omit<OfflineChannel, "savedAt">
) =>
  change(async (tx) => {
    await own(tx, userId)
    const store = tx.objectStore("channels")
    store.put({
      ...channel,
      messages: channel.messages.slice(-MESSAGES),
      savedAt: Date.now(),
    })
    const all = (await done(store.getAll())) as OfflineChannel[]
    all
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(CHANNELS)
      .forEach((old) => store.delete(old.id))
  })

async function all<T>(name: string) {
  const db = await open()
  try {
    return (await done(db.transaction(name).objectStore(name).getAll())) as T[]
  } finally {
    db.close()
  }
}

/** Newest first. */
export const keptChannels = async () =>
  (await all<OfflineChannel>("channels")).sort((a, b) => b.savedAt - a.savedAt)

export const waiting = async () =>
  (await all<Waiting>("waiting")).sort((a, b) => a.at.localeCompare(b.at))

const changed = () => dispatchEvent(new Event(WAITING_CHANGED))

/** userId is null on the offline page, which belongs to whoever owns what
 * the device keeps. */
export const wait = (userId: string | null, message: Waiting) =>
  change(async (tx) => {
    if (userId) await own(tx, userId)
    tx.objectStore("waiting").put(message)
  }).then(changed)

export const stopWaiting = (ref: string) =>
  change((tx) => {
    tx.objectStore("waiting").delete(ref)
  }).then(changed)

/** A request that never reached the portal, not one it refused. */
export const unreachable = (error: unknown) =>
  !navigator.onLine || error instanceof TypeError
