"use client"

import { EllipsisIcon, LogOutIcon, PencilIcon } from "lucide-react"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { report } from "@/lib/report"

import { removeMember } from "../actions"
import { RenameDialog, type Renamed } from "./rename"

/** What can be done to one person or agent of a conversation, at the end of
 * its row: shown on hover, and always on a touch screen. */
export function MemberActions({
  channelId,
  who,
  remove,
}: {
  channelId: string
  who: Renamed & { display_name: string }
  /** Set when the reader may take them out: how they are named for it (an
   * id or @handle), and out of what. */
  remove?: { member: string; from: string }
}) {
  const [doing, setDoing] = React.useState<"rename" | "remove" | null>(null)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={`${who.display_name} 的動作`}
              className="opacity-0 ring-inset focus-visible:opacity-100 in-[li:hover]:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuItem onClick={() => setDoing("rename")}>
            <PencilIcon />
            改名字
          </DropdownMenuItem>
          {remove && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setDoing("remove")}>
                <LogOutIcon />
                移出{remove.from}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameDialog
        channelId={channelId}
        who={doing === "rename" ? who : null}
        onClose={() => setDoing(null)}
      />
      {remove && (
        <ConfirmDialog
          open={doing === "remove"}
          onOpenChange={(open) => !open && setDoing(null)}
          title={`把 ${who.display_name} 移出${remove.from}？`}
          confirmLabel="移出"
          variant="destructive"
          onConfirm={() =>
            report(removeMember(channelId, remove.member), "已移出")
          }
        />
      )}
    </>
  )
}
