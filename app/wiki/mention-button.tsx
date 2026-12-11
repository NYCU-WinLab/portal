"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"

import { setMentionAction } from "./actions"

// For the member this page names: take themselves off it, or come back.
export function MentionButton({
  path,
  hidden,
}: {
  path: string
  hidden: boolean
}) {
  const [pending, start] = React.useTransition()
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const { error } = await setMentionAction(path, !hidden)
          if (error) toast.error(error)
          else toast.success(hidden ? "已恢復" : "已把你從這頁拿掉")
        })
      }
    >
      {hidden ? "恢復我在這頁" : "把我從這頁拿掉"}
    </Button>
  )
}
