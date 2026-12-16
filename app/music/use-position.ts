"use client"

import * as React from "react"

const stamp = () => Date.now()

// Seconds into the song, counting on between the server's reports. A new
// report (a new key) starts it again from the server's figure.
export function usePosition(key: string, positionS: number, running: boolean) {
  const [base, setBase] = React.useState(() => ({ key, at: Date.now() }))
  const [now, setNow] = React.useState(() => Date.now())
  // A new report: count from when it came (set during render, as React
  // recommends for state that follows a prop).
  if (base.key !== key) setBase({ key, at: stamp() })
  React.useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [running, key])
  return running ? positionS + Math.max(0, (now - base.at) / 1000) : positionS
}
