"use client"

import * as React from "react"

/** Brings a row of the list into view once, when a link named it. */
export function ShowRow({ id }: { id: string }) {
  React.useEffect(() => {
    document.getElementById(id)?.scrollIntoView({ block: "center" })
  }, [id])
  return null
}
