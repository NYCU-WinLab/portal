"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"

import { verifyPageAction } from "./actions"

// Records that the member checked the page against reality today.
export function VerifyButton({ path }: { path: string }) {
  const [pending, start] = React.useTransition()
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const { error } = await verifyPageAction(path)
          if (error) toast.error(error)
          else toast.success("已標記驗證")
        })
      }
    >
      {pending ? "標記中…" : "標記已驗證"}
    </Button>
  )
}
