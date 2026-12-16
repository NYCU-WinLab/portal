"use client"

import * as React from "react"

import { ChatPane } from "@/components/chat-layout"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { FileList, FileRow } from "@/components/file-list"
import { RowMenu } from "@/components/row-menu"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { report } from "@/lib/report"

import { purge, restore } from "./actions"
import type { Row } from "./files"
import { Path } from "./path"
import { UploadFooter } from "./upload-footer"

export function TrashPane({ rows }: { rows: Row[] }) {
  const [purging, setPurging] = React.useState<Row | null>(null)
  return (
    <ChatPane
      title={<Path trail={[{ name: "垃圾桶", href: "/cloud/trash" }]} />}
      footer={<UploadFooter />}
    >
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-2 pb-edge">
        {rows.length === 0 ? (
          <EmptyState noun="刪除的檔案" />
        ) : (
          <FileList>
            {rows.map((r) => (
              <FileRow
                key={r.id}
                name={r.name}
                folder={r.kind === "folder"}
                size={r.size}
                time={r.time}
                actions={
                  <RowMenu label={r.name}>
                    <DropdownMenuItem
                      onClick={() =>
                        void report(restore(r.id), `已復原「${r.name}」`).catch(
                          () => {}
                        )
                      }
                    >
                      復原
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setPurging(r)}>
                      永久刪除
                    </DropdownMenuItem>
                  </RowMenu>
                }
              />
            ))}
          </FileList>
        )}
      </div>
      <ConfirmDialog
        open={!!purging}
        onOpenChange={(open) => !open && setPurging(null)}
        title={`永久刪除「${purging?.name}」？`}
        confirmLabel="永久刪除"
        onConfirm={() => report(purge(purging!.id), "已永久刪除")}
      />
    </ChatPane>
  )
}
