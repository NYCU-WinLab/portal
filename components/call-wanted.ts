// The call the member just asked to join (they pressed the call, join or
// answer button).
// Only then does opening ?call= connect at once and turn the microphone on;
// the same address from a link or a reload shows a join button first.
// Its own module so the ringing toast on every page does not load LiveKit.
let wanted: string | null = null

export const wantCall = (callId: string) => {
  wanted = callId
}

/** True once for the call just asked for. */
export const takeWanted = (callId: string) => {
  if (wanted !== callId) return false
  wanted = null
  return true
}
