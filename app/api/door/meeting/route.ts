import { speakerMeeting } from "@/lib/actions/door-greetings"

import { speakerJson, speakerRefused } from "../speaker-auth"

// The next lab meeting for the door speaker's reminder, or {meeting: null}.
export async function GET(request: Request) {
  return (
    speakerRefused(request) ?? speakerJson({ meeting: await speakerMeeting() })
  )
}
