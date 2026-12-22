import { speakerGreetings } from "@/lib/actions/door-greetings"

import { speakerJson, speakerRefused } from "../speaker-auth"

// What the door speaker greets with: suffix, quiet, playlist and phrases keyed
// by display name, and pool and voice holding hour-long signed urls.
export async function GET(request: Request) {
  return speakerRefused(request) ?? speakerJson(await speakerGreetings())
}
