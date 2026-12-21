import { describe, expect, test } from "bun:test"

import { english, sections } from "@/app/service/content"

// /service is a promise to members (issue 728). These pin the parts a review
// found untrue of the code, so a change to the page has to keep them.
const section = (title: string) =>
  sections.find((s) => s.title === title)?.items.join("\n") ?? ""
const en = (prefix: string) => english.find((l) => l.startsWith(prefix)) ?? ""

describe("service page", () => {
  test("names every outside service that gets member data", () => {
    const zh = section("哪些第三方會碰到資料")
    const third = en("Third parties:")
    // Each provider by its own name, so one entry cannot pass for another
    // ("Google Workspace" must not stand in for Google's push service).
    const both = [
      "Google Workspace", // lib/mail.ts, lib/google-calendar.ts
      "Gravatar", // lib/gravatar.ts
      "Mozilla", // lib/web-push.ts
      "Microsoft",
      "APNs", // the iPhone app
      "Twitch", // lib/twitch.ts
      "Bilibili", // lib/bilibili.ts
      "LRCLIB", // lib/lrclib.ts
      "YouTube Music", // lib/youtube.ts
      "GitHub", // lib/ssh-keys.ts
      "GitLab.com",
      "webhook", // lib/actions/inbox-events.ts
    ]
    for (const name of both) {
      expect(zh).toContain(name)
      expect(third).toContain(name)
    }
    // lib/web-push.ts: the browsers' push services, Apple and Google among them
    expect(zh).toContain(
      "瀏覽器的推播服務（Apple、Google、Mozilla、Microsoft）"
    )
    expect(third).toContain(
      "push services of Apple, Google, Mozilla and Microsoft"
    )
    // lib/maps.ts, components/map-card.tsx
    expect(zh).toContain("Google 地圖與 Apple 地圖")
    expect(third).toContain("Google Maps and Apple Maps")
    // lib/groups/google.ts
    expect(zh).toContain("Google 群組")
    expect(third).toContain("Google Groups")
    // lib/actions/files-share.ts
    expect(zh).toContain("公開分享連結")
    expect(third).toContain("public file link")
  })

  test("the closing line claims no more than the list", () => {
    expect(section("哪些第三方會碰到資料")).toContain(
      "除了以上服務，以及成員自己設定的連結或 webhook，資料不會離開實驗室。"
    )
    expect(en("Third parties:")).toContain(
      "Apart from these services, and links or webhooks a member sets up, data does not leave the lab."
    )
    expect(en("Third parties:")).not.toContain("not given to anyone")
  })

  test("announces an unplanned outage outside the portal", () => {
    // Portal announcements are messages in the portal's own chat channel
    // (lib/actions/bulletin.ts), so they are down with the portal.
    const zh = section("中斷公告")
    const outages = en("Outages:")
    expect(zh).toContain("不經過 Portal")
    expect(outages).toContain("outside the portal")
    expect(zh).not.toContain("聊天室")
    expect(outages).not.toContain("lab chat")
  })

  test("every line is a whole, non-empty sentence", () => {
    for (const item of [...sections.flatMap((s) => s.items), ...english]) {
      expect(item.trim().length).toBeGreaterThan(0)
      expect(item.endsWith("；")).toBe(false)
      expect(item.endsWith(";")).toBe(false)
    }
  })
})
