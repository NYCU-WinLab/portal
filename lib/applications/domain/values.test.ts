import { describe, expect, test } from "bun:test"
import { Refusal } from "@/lib/refusal"
import { ApplicationRefusal, type RefusalCode } from "./refusal"
import {
  ApplicantProfile,
  ApplySiteUrl,
  Cohort,
  Email,
  parseRequestedStatus,
  TokenHash,
  Username,
  type ProfileInput,
} from "./values"

const reserved = { has: async (n: string) => ["root", "ssh-gpu"].includes(n) }
const refusal = (code: RefusalCode, field?: string) =>
  new ApplicationRefusal(code, field)

describe("Email", () => {
  test("trims and lowercases", () =>
    expect(Email.parse("  Xiao.Ming@Example.COM ").value).toBe(
      "xiao.ming@example.com"
    ))
  test.each([
    "",
    "a",
    "a@",
    "@b.tw",
    "a@@b.tw",
    "a b@c.tw",
    `${"a".repeat(250)}@b.tw`,
    // nodemailer reads these as a different or an extra recipient
    "a,victim@x.com",
    "x;victim@x.com",
    "<a@b.tw>",
    '"a"@b.tw',
    "a(c)@b.tw",
    "a\\b@c.tw",
    "a:b@c.tw",
    "a@[1.2.3.4]",
    "a\u0000b@c.tw",
    "a\u007fb@c.tw",
    "\u00e9@b.tw",
    "a@b\u00fc.tw",
    "a@localhost",
    "a@b..tw",
    "a@.b.tw",
    "a@b.tw.",
    ".a@b.tw",
    "a.@b.tw",
    "a..b@c.tw",
  ])("rejects %p", (raw) =>
    expect(() => Email.parse(raw)).toThrow(refusal("invalid_input", "email"))
  )
  test("names the field it parses", () =>
    expect(() => Email.parse("x", "nycu_email")).toThrow(
      refusal("invalid_input", "nycu_email")
    ))
  test("gmail dots and plus suffix share a rate key", () => {
    expect(Email.parse("A.B+x@gmail.com").rateKey()).toBe("ab@gmail.com")
    expect(Email.parse("ab@googlemail.com").rateKey()).toBe("ab@gmail.com")
  })
  test("accepts the addr-spec characters", () =>
    expect(Email.parse("a.b+c_d-e'f@mail-1.b.tw").value).toBe(
      "a.b+c_d-e'f@mail-1.b.tw"
    ))
  test("other domains keep dots and drop the plus suffix", () =>
    expect(Email.parse("a.b+x@nycu.edu.tw").rateKey()).toBe("a.b@nycu.edu.tw"))
  test("plus tags share a rate key on every domain", () => {
    expect(Email.parse("victim+1@outlook.com").rateKey()).toBe(
      "victim@outlook.com"
    )
    expect(Email.parse("victim+2@outlook.com").rateKey()).toBe(
      "victim@outlook.com"
    )
    expect(Email.parse("victim@outlook.com").rateKey()).toBe(
      "victim@outlook.com"
    )
  })
})

describe("Username", () => {
  test.each([
    ["ab", false],
    ["abc", true],
    ["a".repeat(32), true],
    ["a".repeat(33), false],
    ["Tim", false],
    ["1abc", false],
    ["x.m_9-w", true],
    ["root", false],
    ["ssh-gpu", false],
  ])("%p valid: %p", async (raw, ok) => {
    const parsing = Username.parse(raw, reserved)
    if (ok) expect((await parsing).value).toBe(raw)
    else
      await expect(parsing).rejects.toThrow(
        refusal("invalid_input", "username")
      )
  })
})

describe("Cohort", () => {
  test.each([
    ["2026-11-24T00:00:00+08:00", 116],
    ["2027-08-31T12:00:00+08:00", 116],
    ["2027-09-01T00:00:00+08:00", 117],
    ["2027-08-31T16:00:00Z", 117],
  ])("defaultFor(%p) = %p", (at, value) =>
    expect(Cohort.defaultFor(new Date(at)).value).toBe(value)
  )
  test("groupPath is the cohort's Keycloak group", () =>
    expect(Cohort.parse(116).groupPath).toBe("/lab-member/116"))
  test.each([99, 1000, 116.5])("rejects %p", (n) =>
    expect(() => Cohort.parse(n)).toThrow(refusal("invalid_input", "cohort"))
  )
})

describe("TokenHash", () => {
  test("accepts 64 lowercase hex", () =>
    expect(TokenHash.parse("a".repeat(64)).value).toBe("a".repeat(64)))
  test.each(["A".repeat(64), "a".repeat(63), "g".repeat(64)])(
    "rejects %p",
    (hex) =>
      expect(() => TokenHash.parse(hex)).toThrow(
        refusal("invalid_input", "token_hash")
      )
  )
})

describe("ApplicantProfile", () => {
  const input: ProfileInput = {
    username: "xmwang",
    chineseName: " 王小明 ",
    firstName: "Xiao-Ming",
    lastName: "Wang",
    studentId: "",
    birthday: "2001-02-03",
    phone: "0912-345 678",
    nycuEmail: " X@NYCU.edu.tw ",
    department: "資工",
    lineUrl: null,
    lineId: "xmwang",
  }
  test("normalizes whitespace, phone, empty optionals and nycu email", async () => {
    const p = await ApplicantProfile.parse(input, reserved)
    expect(p.fields).toEqual({
      ...input,
      chineseName: "王小明",
      studentId: null,
      phone: "0912345678",
      nycuEmail: "x@nycu.edu.tw",
      lineUrl: null,
      lineId: "xmwang",
    })
  })
  test.each([
    ["birthday", "2027-02-30"],
    ["birthday", "1899-12-31"],
    ["birthday", "2001/02/03"],
    ["phone", "0812345678"],
    ["chinese_name", "王".repeat(33)],
    ["first_name", ""],
    ["line_id", "x".repeat(21)],
  ])("rejects %p = %p", async (field, value) => {
    const key = {
      birthday: "birthday",
      phone: "phone",
      chinese_name: "chineseName",
      first_name: "firstName",
      line_id: "lineId",
    }[field]!
    await expect(
      ApplicantProfile.parse({ ...input, [key]: value }, reserved)
    ).rejects.toThrow(refusal("invalid_input", field))
  })
  test.each([
    ["nul", "\u0000"],
    ["bell", "\u0007"],
    ["rlo", "\u202e"],
    ["zwsp", "\u200b"],
    ["bom", "\ufeff"],
  ])("rejects a %s in a text field", async (_name, ch) => {
    for (const [key, field] of [
      ["chineseName", "chinese_name"],
      ["firstName", "first_name"],
      ["lastName", "last_name"],
      ["department", "department"],
    ] as const) {
      await expect(
        ApplicantProfile.parse({ ...input, [key]: `a${ch}b` }, reserved)
      ).rejects.toThrow(refusal("invalid_input", field))
    }
  })
  test("accepts a zero width joiner in an emoji sequence", async () => {
    const name = "👨\u200d👩"
    expect(
      (await ApplicantProfile.parse({ ...input, firstName: name }, reserved))
        .fields.firstName
    ).toBe(name)
  })
  test("counts code points, not UTF-16 units", async () =>
    expect(
      (
        await ApplicantProfile.parse(
          { ...input, chineseName: "😀".repeat(32) },
          reserved
        )
      ).fields.chineseName
    ).toBe("😀".repeat(32)))
  test("diff lists changed fields only", async () => {
    const a = await ApplicantProfile.parse(input, reserved)
    const b = await ApplicantProfile.parse(
      { ...input, phone: "0987654321" },
      reserved
    )
    expect(a.diff(b)).toEqual({
      phone: { from: "0912345678", to: "0987654321" },
    })
  })
})

describe("ApplicantProfile LINE contact", () => {
  const base: ProfileInput = {
    username: "xmwang",
    chineseName: "王小明",
    firstName: "Xiao-Ming",
    lastName: "Wang",
    birthday: "2001-02-03",
    phone: "0912345678",
    department: "資工",
  }
  const parse = (line: Partial<ProfileInput>) =>
    ApplicantProfile.parse({ ...base, ...line }, reserved)

  test.each([
    ["https://line.me/ti/p/AbC_12.-x", "https://line.me/ti/p/AbC_12.-x"],
    ["https://line.me/ti/p/~xmwang", "https://line.me/ti/p/~xmwang"],
    [" https://line.me/ti/p/AbC123/ ", "https://line.me/ti/p/AbC123"],
    ["https://line.me/R/ti/p/AbC123", "https://line.me/ti/p/AbC123"],
    ["https://line.me/R/ti/p/~xmwang/", "https://line.me/ti/p/~xmwang"],
    ["https://LINE.ME/ti/p/AbC123", "https://line.me/ti/p/AbC123"],
  ])("accepts the link %p as %p", async (raw, stored) => {
    const p = await parse({ lineUrl: raw })
    expect(p.fields.lineUrl).toBe(stored)
    expect(p.fields.lineId).toBeNull()
  })
  test.each([
    "http://line.me/ti/p/AbC123",
    "https://lin.ee/AbC123",
    "https://line.me.evil.tw/ti/p/AbC123",
    "https://user@line.me/ti/p/AbC123",
    "https://line.me:8443/ti/p/AbC123",
    "https://line.me/ti/p/AbC123?x=1",
    "https://line.me/ti/p/AbC123?",
    "https://line.me/ti/p/AbC123#x",
    "https://line.me/ti/p/%40shop",
    "https://line.me/ti/p/@shop",
    "https://line.me/R/ti/p/%40shop",
    "https://line.me/ti/g/AbC123",
    "https://line.me/ti/p/",
    "https://line.me/ti/p/AbC123//",
    "https://line.me/ti/p/a/b",
    `https://line.me/ti/p/${"a".repeat(65)}`,
    "line.me/ti/p/AbC123",
    "not a url",
  ])("refuses the link %p", async (raw) => {
    await expect(parse({ lineUrl: raw })).rejects.toThrow(
      refusal("invalid_input", "line_url")
    )
  })
  test("lower-cases a LINE ID", async () => {
    const p = await parse({ lineId: " XM.Wang_1-2 " })
    expect(p.fields.lineId).toBe("xm.wang_1-2")
    expect(p.fields.lineUrl).toBeNull()
  })
  test.each(["abc", "a".repeat(21), "xm wang", "xm@wang", "王小明ab"])(
    "refuses the LINE ID %p",
    async (raw) => {
      await expect(parse({ lineId: raw })).rejects.toThrow(
        refusal("invalid_input", "line_id")
      )
    }
  )
  test("accepts a LINE ID of 4 and of 20 characters", async () => {
    expect((await parse({ lineId: "abcd" })).fields.lineId).toBe("abcd")
    expect((await parse({ lineId: "a".repeat(20) })).fields.lineId).toBe(
      "a".repeat(20)
    )
  })
  test.each([
    [{}],
    [{ lineUrl: null, lineId: null }],
    [{ lineUrl: " ", lineId: "" }],
    [{ lineUrl: "https://line.me/ti/p/AbC123", lineId: "xmwang" }],
  ])("refuses %p: exactly one is needed", async (line) => {
    await expect(parse(line)).rejects.toThrow(
      refusal("invalid_input", "line_url")
    )
  })
  test("diff covers both LINE fields", async () => {
    const a = await parse({ lineId: "xmwang" })
    const b = await parse({ lineUrl: "https://line.me/ti/p/AbC123" })
    expect(a.diff(b)).toEqual({
      line_url: { from: null, to: "https://line.me/ti/p/AbC123" },
      line_id: { from: "xmwang", to: null },
    })
  })
  test("the field names are Chinese", () => {
    expect(refusal("invalid_input", "line_url").chinese).toBe(
      "LINE 好友邀請連結格式不對"
    )
    expect(refusal("invalid_input", "line_id").chinese).toBe("LINE ID格式不對")
  })
})

describe("ApplicationRefusal", () => {
  test("message is the code with its field", () =>
    expect(refusal("invalid_input", "phone").message).toBe(
      "invalid_input:phone"
    ))
  test("is a Refusal", () =>
    expect(refusal("wrong_state")).toBeInstanceOf(Refusal))
  test("chinese names the field", () =>
    expect(refusal("invalid_input", "phone").chinese).toBe("電話格式不對"))
  test("parseRequestedStatus refuses unknown values", () =>
    expect(() => parseRequestedStatus("phd")).toThrow(
      refusal("invalid_input", "requested_status")
    ))
})

describe("ApplySiteUrl", () => {
  test.each([
    ["https://apply.winlab.tw", "https://apply.winlab.tw"],
    ["  https://apply.winlab.tw/ ", "https://apply.winlab.tw"],
    ["https://Apply.WinLab.TW", "https://apply.winlab.tw"],
    ["https://winlab.tw", "https://winlab.tw"],
    ["https://a.b.winlab.tw/", "https://a.b.winlab.tw"],
    ["https://apply-1.winlab.tw", "https://apply-1.winlab.tw"],
    ["https://winlab.tw:443", "https://winlab.tw"],
  ])("accepts %s as %s", (raw, origin) =>
    expect(ApplySiteUrl.parse(raw)).toBe(origin)
  )
  test.each([
    "",
    "not a url",
    "http://apply.winlab.tw",
    "https://evilwinlab.tw",
    "https://winlab.tw.evil.com",
    "https://apply.winlab.tw.evil.com",
    "https://example.com",
    "https://user@apply.winlab.tw",
    "https://user:pw@apply.winlab.tw",
    "https://apply.winlab.tw:8443",
    "https://apply.winlab.tw/apply",
    "https://apply.winlab.tw/?a=1",
    "https://apply.winlab.tw/#top",
    "https://apply.winlab.tw?",
    "https://apply.winlab.tw#",
    "javascript:alert(1)",
    "https://.winlab.tw",
    "https://a..winlab.tw",
    "https://*.winlab.tw",
    "https://apply_x.winlab.tw",
    "https://-a.winlab.tw",
    "https://a-.winlab.tw",
    "https://winlab.tw.",
    `https://${"a".repeat(64)}.winlab.tw`,
  ])("refuses %p", (raw) =>
    expect(() => ApplySiteUrl.parse(raw)).toThrow(
      refusal("invalid_input", "apply_site_url")
    )
  )
})
