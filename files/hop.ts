import { readFile } from "node:fs/promises"

/**
 * How old the host's last hop check may be. The host checks every hour
 * (files/host/portal-files-hop.timer); this covers a day of missed runs.
 */
export const HOP_MAX_AGE_MS = 26 * 3_600_000

/**
 * Passes only while the host's last check of the path to the storage passed
 * and is recent. files/hop-check.sh writes the file: "ok <unix seconds> ..."
 * when every hop was private and the same as recorded, anything else when
 * not. A missing, failed or old check stops the service (fail closed).
 */
export async function checkHop(
  file: string,
  now = Date.now(),
  maxAge = HOP_MAX_AGE_MS
) {
  const text = await readFile(file, "utf8")
  const passed = /^ok (\d+)\b/.exec(text)
  if (!passed)
    throw new Error(
      `hop check failed: ${text.split("\n")[0].slice(0, 200) || "empty"}`
    )
  const age = now - Number(passed[1]) * 1000
  if (age > maxAge)
    throw new Error(`hop check is ${Math.round(age / 3_600_000)} h old`)
}
