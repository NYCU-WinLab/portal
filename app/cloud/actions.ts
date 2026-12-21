"use server"

import { revalidatePath } from "next/cache"

import { type Action, errorMessage, runAction } from "@/lib/actions/define"
import {
  createFolder,
  deleteFile,
  findFiles,
  getFileDownload,
  listFiles,
  listSharedFiles,
  moveFile,
  purgeFile,
  renameFile,
  restoreFile,
} from "@/lib/actions/files"
import {
  archiveProject,
  unarchiveProject,
  updateProject,
} from "@/lib/actions/files-projects"
import {
  createFileLink,
  removeFileLink,
  shareFile,
  unshareFile,
} from "@/lib/actions/files-share"
import { requireActor } from "@/lib/auth/session"

import { row } from "./rows"

// The cloud pages' calls: the same actions MCP and agents run.

async function call<T>(action: Action, input: unknown, reads = false) {
  const actor = await requireActor("/cloud")
  try {
    const result = (await runAction(action, actor, input)) as T
    if (!reads) revalidatePath("/cloud", "layout")
    return { result }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

export const addFolder = async (folder_id: string | null, name: string) =>
  call(createFolder, { folder_id, name })
export const rename = async (id: string, name: string) =>
  call(renameFile, { id, name })
export const move = async (id: string, folder_id: string | null) =>
  call(moveFile, { id, folder_id })
export const trash = async (id: string) => call(deleteFile, { id })
export const restore = async (id: string) => call(restoreFile, { id })
export const purge = async (id: string) => call(purgeFile, { id })
export const archive = async (id: string) => call(archiveProject, { id })
export const unarchive = async (id: string) => call(unarchiveProject, { id })
export const setProject = async (
  id: string,
  input: { owner_id?: string | null; limit_gb?: number | null }
) => call(updateProject, { id, ...input })
export const address = async (id: string) =>
  call<{ url: string }>(getFileDownload, { id }, true)

/** The folders in one folder, for choosing where to move something. */
export async function folders(folder_id: string | null) {
  const { result, error } = await call<
    Awaited<ReturnType<typeof listFiles.run>>
  >(listFiles, { folder_id }, true)
  if (!result) return { error }
  return {
    result: {
      trail: result.trail,
      own: result.role === "owner",
      folders: result.entries
        .filter((e) => e.kind === "folder")
        .map(({ id, name }) => ({ id, name })),
    },
  }
}

export type Place = "recent" | "mine" | "shared"

/** What the picker in chat shows: a place, a folder in it, or a search. */
export async function browse(at: {
  place: Place
  folder?: string | null
  query?: string
}) {
  type Entry = Parameters<typeof row>[0] & {
    owner?: string
    match?: "name" | "content" | null
    excerpt?: string | null
  }
  const read =
    at.query || at.place === "recent"
      ? call<{ entries: Entry[] }>(findFiles, { query: at.query ?? "" }, true)
      : at.place === "shared" && !at.folder
        ? call<{ entries: Entry[] }>(listSharedFiles, {}, true)
        : call<{ entries: Entry[] }>(
            listFiles,
            { folder_id: at.folder ?? null },
            true
          )
  const { result, error } = await read
  if (!result) return { error }
  const trail =
    (result as { trail?: { id: string; name: string }[] }).trail ?? []
  return {
    result: {
      here: trail.at(-1)?.name,
      up: trail.at(-2)?.id ?? null,
      upName: trail.at(-2)?.name ?? null,
      rows: result.entries.map((e) => ({
        ...row(e),
        bytes: e.size,
        // Only a hit inside the text is explained by its excerpt.
        excerpt: e.match === "content" ? (e.excerpt ?? null) : null,
      })),
    },
  }
}

/** who is a member's id, or "group:" and a project group's slug. */
export const share = async (
  id: string,
  who: string,
  role: "viewer" | "editor"
) =>
  call(shareFile, {
    id,
    role,
    ...(who.startsWith("group:") ? { group: who.slice(6) } : { user_id: who }),
  })
export const unshare = async (id: string, share_id: string) =>
  call(unshareFile, { id, share_id })
export const openLink = async (id: string, days?: number) =>
  call<{ url: string }>(createFileLink, { id, days })
export const closeLink = async (id: string) => call(removeFileLink, { id })
