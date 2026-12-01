// WinLab TTS (tts.winlab.tw): text to speech in members' cloned voices,
// with the OpenAI audio API. The door's voice job speaks its clips here and
// checks each take with the service's Whisper.
//   GET  /v1/audio/voices                 -> the voices the key may use
//   POST /v1/audio/speech                 -> audio bytes
//   POST /v1/audio/transcriptions (expected) -> expected_score 0..1

// Speech waits for the lab GPU; the voice list is read while a page renders.
const TIMEOUT_MS = 120_000
const LIST_TIMEOUT_MS = 5_000

export type TtsVoice = { username: string; name: string }

function config() {
  const key = process.env.TTS_API_KEY
  if (!key) return null
  const base = (process.env.TTS_API_URL ?? "https://tts.winlab.tw").replace(
    /\/+$/,
    ""
  )
  return { base, key }
}

export function ttsConfigured() {
  return config() !== null
}

async function call(path: string, init: RequestInit, timeout = TIMEOUT_MS) {
  const setup = config()
  if (!setup) throw new Error("TTS_API_KEY is not set")
  const response = await fetch(`${setup.base}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${setup.key}`, ...init.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok)
    throw new Error(`tts ${path}: HTTP ${response.status}`, {
      cause: await response.text().catch(() => ""),
    })
  return response
}

/** The voices every member may speak in: shared and ready, by the owner's
 * lab account name, which is what speech takes as voice. */
export async function ttsVoices(): Promise<TtsVoice[]> {
  const response = await call(
    "/v1/audio/voices",
    { method: "GET" },
    LIST_TIMEOUT_MS
  )
  const body = (await response.json()) as {
    data?: {
      username?: string | null
      name?: string
      shared?: boolean
      status?: string
    }[]
  }
  return (body.data ?? []).flatMap((voice) =>
    voice.shared && voice.status === "ready" && voice.username
      ? [{ username: voice.username, name: voice.name ?? voice.username }]
      : []
  )
}

/** One take of text in voice, as mp3. */
export async function ttsSpeak(text: string, voice: string) {
  const response = await call("/v1/audio/speech", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "indextts-2",
      input: text,
      voice,
      response_format: "mp3",
    }),
  })
  return Buffer.from(await response.arrayBuffer())
}

/** How closely a take says expected, 0 to 1, by Whisper and pinyin. */
export async function ttsScore(audio: Buffer, expected: string) {
  const form = new FormData()
  form.append(
    "file",
    new Blob([new Uint8Array(audio)], { type: "audio/mpeg" }),
    "take.mp3"
  )
  form.append("model", "whisper-1")
  form.append("language", "zh")
  form.append("expected", expected)
  const response = await call("/v1/audio/transcriptions", {
    method: "POST",
    body: form,
  })
  const body = (await response.json()) as { expected_score?: number }
  return typeof body.expected_score === "number" ? body.expected_score : 0
}
