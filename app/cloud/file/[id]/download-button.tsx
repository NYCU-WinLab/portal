"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"

import { address } from "../../actions"

export function DownloadButton({
  id,
  children,
}: {
  id: string
  children: React.ReactNode
}) {
  return (
    <Button
      onClick={async () => {
        const { result, error } = await address(id)
        if (error || !result) toast.error(error ?? "下載不了")
        else window.location.assign(result.url)
      }}
    >
      {children}
    </Button>
  )
}
