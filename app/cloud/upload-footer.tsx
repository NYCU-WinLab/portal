"use client"

import * as React from "react"

import { UploadBar } from "@/components/upload-bar"

import {
  cancel,
  getServerUploads,
  getUploads,
  retry,
  subscribe,
} from "./uploads"

export const useUploads = () =>
  React.useSyncExternalStore(subscribe, getUploads, getServerUploads)

/** The line at the foot of every cloud page while something is on its way.
 * One that failed shows once the others are through. */
export function UploadFooter() {
  const { jobs, done, doneBytes } = useUploads()
  const job = jobs.find((j) => j.state !== "failed") ?? jobs[0]
  if (!job) return null
  const total = jobs.reduce((sum, j) => sum + j.file.size, doneBytes)
  const sent = jobs.reduce((sum, j) => sum + j.sent, doneBytes)
  return (
    <UploadBar
      name={job.file.name}
      at={done + jobs.indexOf(job) + 1}
      count={done + jobs.length}
      progress={total ? sent / total : 0}
      error={job.error}
      onRetry={() => retry(job.key)}
      onCancel={() => cancel(job.key)}
    />
  )
}
