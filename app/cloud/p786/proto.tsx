"use client"

import { ArchiveIcon, ArchiveRestoreIcon, FolderPlusIcon, UploadIcon } from "lucide-react"
import { toast } from "sonner"

import { ChatPane } from "@/components/chat-layout"
import { FileList, FileRow } from "@/components/file-list"
import { Button } from "@/components/ui/button"

import { Path } from "../path"

type Row = {
  id: string
  name: string
  kind: "folder" | "file"
  size?: string
  time: string
  by?: string
}

// Prototype for issue 786, made-up data only.
export function ProtoPane({
  trail,
  rows,
  mode,
  name,
}: {
  trail: { name: string; href: string }[]
  rows: Row[]
  mode: "project" | "archived" | "list"
  name?: string
}) {
  return (
    <ChatPane
      title={<Path trail={trail} />}
      actions={
        mode === "project" ? (
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label="封存"
              onClick={() =>
                toast.success(`已封存「${name}」`, {
                  action: { label: "復原", onClick: () => {} },
                  duration: 600_000,
                })
              }
            >
              <ArchiveIcon />
            </Button>
            <Button variant="ghost" size="icon" aria-label="新增資料夾">
              <FolderPlusIcon />
            </Button>
            <Button>
              <UploadIcon />
              上傳
            </Button>
          </div>
        ) : mode === "archived" ? (
          <Button variant="outline">
            <ArchiveRestoreIcon />
            取消封存
          </Button>
        ) : undefined
      }
    >
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-2 pb-edge">
        <FileList>
          {rows.map((r) => (
            <FileRow
              key={r.id}
              name={r.name}
              folder={r.kind === "folder"}
              by={r.by}
              size={r.size}
              time={r.time}
              {...(mode === "list"
                ? { href: `/cloud/p786/${r.id}` }
                : { onPress: () => {} })}
            />
          ))}
        </FileList>
      </div>
    </ChatPane>
  )
}
