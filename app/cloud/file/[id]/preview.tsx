"use client"

import dynamic from "next/dynamic"
import * as React from "react"

const PdfView = dynamic(
  () => import("@/components/pdf-view").then((m) => m.PdfView),
  { ssr: false }
)

export function Preview({
  kind,
  src,
  name,
}: {
  kind: "pdf" | "image"
  src: string
  name: string
}) {
  const [page, setPage] = React.useState(1)
  return kind === "pdf" ? (
    <PdfView file={src} page={page} onPageChange={setPage} />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- served by /cloud behind the session
    <img src={src} alt={name} className="max-w-full self-start" />
  )
}
