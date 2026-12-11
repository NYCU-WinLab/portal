import {
  afterAll,
  beforeAll,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test"

import type { LabMember } from "@/lib/keycloak"

// Keycloak is stubbed: the directory lists only accounts in a /lab-member
// status group, whatever their older role attribute says.
const account = (id: string, attributes: Record<string, string> = {}) => ({
  id,
  username: id,
  attributes: { chinese_name: id, ...attributes },
})

const keycloak = await import("@/lib/keycloak")
mock.module("@/lib/keycloak", () => ({
  ...keycloak,
  realmAccounts: async () => [
    account("no-group", { role: "alumni", admissionYear: "100" }),
    account("cohort-only"),
    account("undergrad"),
    account("undergrad-with-position", { position: "網管" }),
    account("master"),
    account("master-no-cohort", { admissionYear: "114" }),
    account("assistant", { position: "專任助理" }),
    account("alumnus", { position: "94專題生" }),
  ],
  labDirectory: async () =>
    new Map<string, LabMember>([
      ["cohort-only", { cohort: 114 }],
      ["undergrad", { status: "undergrad", cohort: 113 }],
      ["undergrad-with-position", { status: "undergrad" }],
      ["master", { status: "master", cohort: 114 }],
      ["master-no-cohort", { status: "master" }],
      ["assistant", { status: "assistant" }],
      ["alumnus", { status: "alumni", cohort: 94 }],
    ]),
}))

mock.module("@/lib/actions/member-aliases", () => ({
  memberExtras: async () =>
    new Map([
      [
        "master",
        { user_id: "u-master", aliases: ["mike"], wiki: "people/mike" },
      ],
    ]),
}))

const { listLabMembers } = await import("@/lib/actions/members")
const actor = { userId: "test" } as Parameters<typeof listLabMembers.run>[0]

// Academic year 115 (August 2026 to July 2027).
beforeAll(() => setSystemTime(new Date("2026-12-04T04:00:00Z")))
afterAll(() => setSystemTime())

test("lists only accounts in a status group, in status order", async () => {
  const members = await listLabMembers.run(actor, {})
  expect(members.map((m) => m.id)).toEqual([
    "assistant",
    "master",
    "master-no-cohort",
    "undergrad",
    "undergrad-with-position",
    "alumnus",
  ])
})

test("titles: 碩X from the cohort group, 專題生 for undergrads, else position", async () => {
  const members = await listLabMembers.run(actor, {})
  const title = Object.fromEntries(members.map((m) => [m.id, m.title]))
  expect(title).toEqual({
    assistant: "專任助理",
    master: "碩二",
    // No cohort group: the admissionYear attribute is not read.
    "master-no-cohort": null,
    undergrad: "專題生",
    "undergrad-with-position": "專題生",
    alumnus: "94專題生",
  })
  expect(members.find((m) => m.id === "master-no-cohort")?.cohort).toBeNull()
})

test("adds the portal user, aliases and person page when there is one", async () => {
  const members = await listLabMembers.run(actor, {})
  const master = members.find((m) => m.id === "master")
  expect(master).toMatchObject({
    user_id: "u-master",
    aliases: ["mike"],
    wiki: "people/mike",
  })
  expect(members.find((m) => m.id === "undergrad")).toMatchObject({
    user_id: null,
    aliases: [],
    wiki: null,
  })
})
