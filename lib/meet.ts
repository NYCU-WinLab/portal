// meet.winlab.tw, the lab's own meeting rooms. Portal books a room there
// for each online room booking through meet's service API
// (/api/actions/<name>, Bearer MEET_SERVICE_KEY); the link comes back at
// once. Off when the key is empty, and the GitLab Teams pipeline is used.
const timeout = () => AbortSignal.timeout(10_000)

export const meetConfigured = () => Boolean(process.env.MEET_SERVICE_KEY)

const base = () => process.env.MEET_URL ?? "https://meet.winlab.tw"

/**
 * meet answered and refused the action (4xx): nothing was made, so asking
 * again cannot double up. A timeout, network error or 5xx leaves the
 * outcome unknown and throws a plain Error.
 */
export class MeetRefused extends Error {}

/** Runs one of meet's actions as portal; throws meet's message. */
export async function meetAction<T = Record<string, unknown>>(
  name: string,
  input: Record<string, unknown>
): Promise<T> {
  const response = await fetch(`${base()}/api/actions/${name}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.MEET_SERVICE_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(input),
    signal: timeout(),
  })
  const body = (await response.json().catch(() => ({}))) as {
    error?: string
  } & T
  const message = body.error ?? `meet ${response.status}`
  if (response.status >= 400 && response.status < 500)
    throw new MeetRefused(message)
  if (!response.ok) throw new Error(message)
  return body
}

/** One file of a chat call's recording as meet answers it, for streaming on
 * to the browser; a Range header goes along so a video can seek. */
export const meetRecordingFile = (
  id: string,
  file: string,
  range?: string | null
) =>
  fetch(
    `${base()}/api/recordings/${encodeURIComponent(id)}/${encodeURIComponent(file)}`,
    {
      headers: {
        authorization: `Bearer ${process.env.MEET_SERVICE_KEY}`,
        ...(range ? { range } : {}),
      },
      cache: "no-store",
    }
  )

/** The host meet links live on, for checking a join link. */
export const meetHost = () => new URL(base()).host
