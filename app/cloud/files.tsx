"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  FolderPlusIcon,
  UploadIcon,
  UsersIcon,
} from "lucide-react"
import { toast } from "sonner"

import { ChatPane } from "@/components/chat-layout"
import { EmptyState } from "@/components/empty-state"
import { FileList, FileRow } from "@/components/file-list"
import { FormDialog, FormField } from "@/components/form-dialog"
import { RowMenu } from "@/components/row-menu"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { sendToChat } from "@/lib/chat/refs"
import { report } from "@/lib/report"
import { viewerLink } from "@/lib/viewer-link"
import { cn } from "@/lib/utils"

import {
  addFolder,
  address,
  archive,
  rename,
  restore,
  trash,
  unarchive,
} from "./actions"
import { MoveDialog } from "./move-dialog"
import { Path } from "./path"
import { UploadFooter } from "./upload-footer"
import { upload } from "./uploads"

type Role = "viewer" | "editor" | "owner"

export type Row = {
  id: string
  name: string
  kind: "folder" | "file"
  size?: string
  time: string
  /** Others can see it. */
  shared?: boolean
  /** Whose it is, among what others shared. */
  by?: string
  /** What the member may do with it, when the folder does not say. */
  role?: Role
}

async function download(id: string) {
  const { result, error } = await address(id)
  if (result) window.location.assign(result.url)
  else toast.error(error)
}

/** A document or a sheet opens in the viewer, as the file page's button
 * does. */
function openInViewer(row: Row) {
  const link = viewerLink(row)
  if (link) window.location.assign(link)
}

async function remove(row: Row) {
  const { error } = await trash(row.id)
  if (error) return void toast.error(error)
  toast.success(`已刪除「${row.name}」`, {
    action: {
      label: "復原",
      onClick: () =>
        void report(restore(row.id), `已復原「${row.name}」`).catch(() => {}),
    },
  })
}

/** Files dropped on the page. A folder has to be packed first. */
function dropped(data: DataTransfer) {
  const items = [...data.items].filter((i) => i.kind === "file")
  const isFolder = (i: DataTransferItem) => i.webkitGetAsEntry()?.isDirectory
  if (items.some(isFolder)) toast.error("資料夾要先壓縮成 zip")
  return items.filter((i) => !isFolder(i)).flatMap((i) => i.getAsFile() ?? [])
}

/** Archives a project, with an undo; the page follows by itself. */
async function archiveWithUndo(project: Project) {
  const { error } = await archive(project.folder_id)
  if (error) return void toast.error(error)
  toast.success(`已封存「${project.name}」`, {
    action: {
      label: "復原",
      onClick: () =>
        void report(
          unarchive(project.folder_id),
          `已取消封存「${project.name}」`
        ).catch(() => {}),
    },
  })
}

/** A project's top folder, as list_files tells it. */
type Project = {
  folder_id: string
  name: string
  archived: boolean
  can_archive: boolean
}

export function FilesPane({
  folder,
  role,
  trail,
  rows,
  current,
  project,
  noun,
}: {
  /** Where new files go; undefined on a list that is no folder. */
  folder?: string | null
  role: Role
  trail: { name: string; href: string }[]
  rows: Row[]
  /** The one whose sharing is open. */
  current?: string
  /** At a project's top folder: archiving it is here. */
  project?: Project
  /** What an empty list has none of. */
  noun?: string
}) {
  const router = useRouter()
  const input = React.useRef<HTMLInputElement>(null)
  const [renaming, setRenaming] = React.useState<Row | null>(null)
  const [moving, setMoving] = React.useState<Row | null>(null)
  const [over, setOver] = React.useState(false)
  const adds = folder !== undefined && role !== "viewer"

  const actions = (r: Row) => {
    const can = r.role ?? role
    const edits = can !== "viewer"
    if (!edits && r.kind === "folder") return undefined
    return (
      <RowMenu label={r.name}>
        {can === "owner" && (
          <DropdownMenuItem
            onClick={() =>
              router.push(`${trail.at(-1)!.href}?share=${r.id}`, {
                scroll: false,
              })
            }
          >
            分享
          </DropdownMenuItem>
        )}
        {r.kind === "file" && viewerLink(r) && (
          <DropdownMenuItem onClick={() => openInViewer(r)}>
            在 Viewer 打開
          </DropdownMenuItem>
        )}
        {r.kind === "file" && (
          <DropdownMenuItem onClick={() => void download(r.id)}>
            下載
          </DropdownMenuItem>
        )}
        {r.kind === "file" && (
          <DropdownMenuItem
            onClick={() => router.push(sendToChat({ kind: "file", id: r.id }))}
          >
            傳到聊天室
          </DropdownMenuItem>
        )}
        {edits && (
          <>
            <DropdownMenuItem onClick={() => setRenaming(r)}>
              重新命名
            </DropdownMenuItem>
            {folder !== undefined && (
              <DropdownMenuItem onClick={() => setMoving(r)}>
                移動
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void remove(r)}>
              刪除
            </DropdownMenuItem>
          </>
        )}
      </RowMenu>
    )
  }

  return (
    <ChatPane
      title={<Path trail={trail} />}
      footer={<UploadFooter />}
      actions={
        project?.can_archive && project.archived ? (
          <Button
            variant="outline"
            onClick={() =>
              void report(
                unarchive(project.folder_id),
                `已取消封存「${project.name}」`
              ).catch(() => {})
            }
          >
            <ArchiveRestoreIcon />
            取消封存
          </Button>
        ) : (
          adds && (
            <div className="flex items-center gap-2">
              {project?.can_archive && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="封存"
                  onClick={() => void archiveWithUndo(project)}
                >
                  <ArchiveIcon />
                </Button>
              )}
              <FormDialog
                trigger={
                  <Button variant="ghost" size="icon" aria-label="新增資料夾">
                    <FolderPlusIcon />
                  </Button>
                }
                title="新增資料夾"
                submitLabel="新增"
                onSubmit={(data) => {
                  const name = String(data.get("name"))
                  return report(addFolder(folder, name), `已新增「${name}」`)
                }}
              >
                <FormField label="名稱" required>
                  <Input name="name" maxLength={200} />
                </FormField>
              </FormDialog>
              <Button onClick={() => input.current?.click()}>
                <UploadIcon />
                上傳
              </Button>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                aria-label="選要上傳的檔案"
                onChange={(event) => {
                  upload([...(event.target.files ?? [])], folder)
                  event.target.value = ""
                }}
              />
            </div>
          )
        )
      }
    >
      <div
        className={cn(
          "-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-2 pb-edge transition-colors duration-state",
          over && "bg-muted"
        )}
        {...(adds && {
          onDragOver: (event: React.DragEvent) => {
            if (!event.dataTransfer.types.includes("Files")) return
            event.preventDefault()
            setOver(true)
          },
          onDragLeave: (event: React.DragEvent) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node))
              setOver(false)
          },
          onDrop: (event: React.DragEvent) => {
            event.preventDefault()
            setOver(false)
            upload(dropped(event.dataTransfer), folder)
          },
        })}
      >
        {rows.length === 0 ? (
          <EmptyState
            noun={noun ?? (folder === undefined ? "共用的檔案" : "檔案")}
          />
        ) : (
          <FileList>
            {rows.map((r) => (
              <FileRow
                key={r.id}
                name={r.name}
                folder={r.kind === "folder"}
                by={r.by}
                size={r.size}
                time={r.time}
                mark={r.shared && <UsersIcon aria-label="已分享" />}
                current={r.id === current}
                {...(r.kind === "folder"
                  ? { href: `/cloud/${r.id}`, prefetch: true }
                  : {
                      onPress: () =>
                        viewerLink(r) ? openInViewer(r) : void download(r.id),
                    })}
                actions={actions(r)}
              />
            ))}
          </FileList>
        )}
      </div>
      <FormDialog
        key={renaming?.id}
        open={!!renaming}
        onOpenChange={(open) => !open && setRenaming(null)}
        title="重新命名"
        submitLabel="儲存"
        onSubmit={(data) =>
          report(rename(renaming!.id, String(data.get("name"))), "已重新命名")
        }
      >
        <FormField label="名稱" required>
          <Input name="name" maxLength={200} defaultValue={renaming?.name} />
        </FormField>
      </FormDialog>
      {moving && folder !== undefined && (
        <MoveDialog
          id={moving.id}
          name={moving.name}
          from={folder}
          onClose={() => setMoving(null)}
        />
      )}
    </ChatPane>
  )
}
