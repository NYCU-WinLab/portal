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
    // lib/mail.ts, lib/gravatar.ts, lib/web-push.ts, the iPhone app's APNs
    for (const name of ["Google Workspace", "Gravatar", "Apple"]) {
      expect(zh).toContain(name)
      expect(third).toContain(name)
    }
    for (const service of ["Google", "Mozilla", "Microsoft"]) {
      expect(zh).toContain(service)
      expect(third).toContain(service)
    }
    expect(zh).toContain("推播服務")
    expect(third).toContain("push services")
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

  test("member duties read as whole sentences", () => {
    for (const item of sections.flatMap((s) => s.items))
      expect(item.endsWith("；")).toBe(false)
  })
})
