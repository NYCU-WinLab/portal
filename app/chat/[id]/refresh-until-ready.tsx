"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

const EVERY_MS = 20_000

/** Asks again while a recording is being saved: meet's uploader works on
 * another machine and tells portal nothing when a file is ready. */
export function RefreshUntilReady() {
  const router = useRouter()
  React.useEffect(() => {
    const timer = setInterval(() => router.refresh(), EVERY_MS)
    return () => clearInterval(timer)
  }, [router])
  return null
}
