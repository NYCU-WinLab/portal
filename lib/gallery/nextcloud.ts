// Portal's own files live in Nextcloud (WebDAV), in one account the lab
// set up for it, each app in its own folder: gallery/<photo id>/<file>,
// chat/<attachment id>/<file> and music/<clip id>/<file>. The account may
// hold other apps' files, so nothing here ever reaches outside the folder it
// was given.

function config(root: string) {
  const url = process.env.GALLERY_NEXTCLOUD_URL
  const user = process.env.GALLERY_NEXTCLOUD_USER
  const password = process.env.GALLERY_NEXTCLOUD_APP_PASSWORD
  if (!url || !user || !password) throw new Error("Nextcloud 沒有設定")
  return {
    base: `${url.replace(/\/$/, "")}/remote.php/dav/files/${encodeURIComponent(user)}/${root}`,
    authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
  }
}

const segment = /^[A-Za-z0-9._-]+$/

async function dav(
  root: string,
  method: string,
  url: string,
  init: RequestInit = {}
) {
  return fetch(url, {
    ...init,
    method,
    headers: { authorization: config(root).authorization, ...init.headers },
  })
}

function fail(action: string, response: Response): never {
  throw new Error(`Nextcloud ${action} failed: ${response.status}`)
}

/** The files of one folder (one record each: a photo, an attachment). */
function folder(rootOf: () => string) {
  /** The folder of one record, or a file in it. Rejects anything that
   * could climb out of the app's folder. */
  function path(id: string, file?: string) {
    if (!segment.test(id) || (file !== undefined && !segment.test(file)))
      throw new Error(`Bad Nextcloud path: ${id}/${file ?? ""}`)
    const { base } = config(rootOf())
    return file ? `${base}/${id}/${file}` : `${base}/${id}/`
  }

  /** Stores the files of one record, creating its folder (and the app's
   * folder, the first time) first. */
  async function put(
    id: string,
    files: { name: string; body: Uint8Array | ReadableStream; type: string }[]
  ) {
    const root = rootOf()
    let made = await dav(root, "MKCOL", path(id))
    if (made.status === 409) {
      // 409: the app's own folder is not there yet.
      const top = await dav(root, "MKCOL", `${config(root).base}/`)
      if (!top.ok && top.status !== 405) fail("MKCOL", top)
      made = await dav(root, "MKCOL", path(id))
    }
    // 405: the folder is already there.
    if (!made.ok && made.status !== 405) fail("MKCOL", made)
    for (const file of files) {
      const response = await dav(root, "PUT", path(id, file.name), {
        body: file.body as BodyInit,
        headers: { "content-type": file.type },
        // A stream body needs half duplex in Node's fetch.
        ...(file.body instanceof ReadableStream ? { duplex: "half" } : {}),
      } as RequestInit)
      if (!response.ok) fail("PUT", response)
    }
  }

  /** Streams one file; passes Range through so videos can seek. */
  async function get(id: string, file: string, range?: string | null) {
    const response = await dav(rootOf(), "GET", path(id, file), {
      headers: range ? { range } : {},
    })
    if (response.status === 404) return null
    if (!response.ok && response.status !== 206) fail("GET", response)
    return response
  }

  /** Whether the record's folder is there (tests and checks). */
  async function exists(id: string) {
    const response = await dav(rootOf(), "PROPFIND", path(id), {
      headers: { depth: "0" },
    })
    if (response.status === 404) return false
    if (!response.ok) fail("PROPFIND", response)
    return true
  }

  /** Deletes the record's folder with every file in it. */
  async function remove(id: string) {
    const response = await dav(rootOf(), "DELETE", path(id))
    if (!response.ok && response.status !== 404) fail("DELETE", response)
  }

  return { put, get, exists, remove }
}

const photos = folder(() => process.env.GALLERY_NEXTCLOUD_ROOT || "gallery")

export const putPhotoFiles = photos.put
export const getPhotoFile = photos.get
export const deletePhotoFiles = photos.remove

/** Chat attachments (issue 519), apart from the gallery's folder. */
export const chatFiles = folder(() => process.env.CHAT_NEXTCLOUD_ROOT || "chat")
/** Clips members uploaded to play (issue 642). */
export const musicClipFiles = folder(
  () => process.env.MUSIC_NEXTCLOUD_ROOT || "music"
)
/** Memes of the gallery's meme area (issue 704). */
export const memeFiles = folder(
  () => process.env.MEME_NEXTCLOUD_ROOT || "memes"
)
