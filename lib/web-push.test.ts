import { expect, test } from "bun:test"

import { pushEndpointAllowed } from "@/lib/web-push"

test("the push services' endpoints pass", () => {
  for (const ok of [
    "https://fcm.googleapis.com/fcm/send/abc:def",
    "https://fcm.googleapis.com/wp/abc",
    "https://android.googleapis.com/gcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QAbc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])
    expect([ok, pushEndpointAllowed(ok)]).toEqual([ok, true])
})

test("anything else is refused", () => {
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://user:pw@fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com.evil.test/abc",
    "https://evilfcm.googleapis.com/abc",
    "https://push.apple.com/abc",
    "https://push.apple.com.evil.test/abc",
    "https://evilpush.apple.com/abc",
    "https://notify.windows.com/abc",
    "https://updates-autopush.stage.mozaws.net/wpush/v2/abc",
    "https://10.0.0.1/abc",
    "https://localhost/abc",
    "https://portal.winlab.tw/api/x",
    "not a url",
  ])
    expect([bad, pushEndpointAllowed(bad)]).toEqual([bad, false])
})
