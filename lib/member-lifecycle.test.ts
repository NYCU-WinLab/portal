import { describe, expect, test } from "bun:test"

import {
  assignableStatusesFor,
  canManageMemberStatus,
  extractLabGroups,
  isOffboardingComplete,
  planLabGroupTransition,
} from "@/lib/member-lifecycle"

describe("canManageMemberStatus & assignableStatusesFor", () => {
  test("portal admin can manage every status", () => {
    const role = { isPortalAdmin: true, isAccountsAdmin: false }
    expect(canManageMemberStatus(role, "teacher", "alumni")).toBe(true)
    expect(canManageMemberStatus(role, "master", "assistant")).toBe(true)
    expect(assignableStatusesFor(role)).toEqual([
      "teacher",
      "assistant",
      "doctoral",
      "master",
      "undergrad",
      "alumni",
    ])
  })

  test("accounts admin can manage student/alumni statuses only", () => {
    const role = { isPortalAdmin: false, isAccountsAdmin: true }
    expect(canManageMemberStatus(role, "master", "doctoral")).toBe(true)
    expect(canManageMemberStatus(role, "undergrad", "alumni")).toBe(true)
    expect(canManageMemberStatus(role, "teacher", "alumni")).toBe(false)
    expect(canManageMemberStatus(role, "master", "assistant")).toBe(false)
    expect(assignableStatusesFor(role)).toEqual([
      "undergrad",
      "master",
      "doctoral",
      "alumni",
    ])
  })

  test("non-admin cannot manage any status", () => {
    const role = { isPortalAdmin: false, isAccountsAdmin: false }
    expect(canManageMemberStatus(role, "master", "alumni")).toBe(false)
    expect(assignableStatusesFor(role)).toEqual([])
  })
})

describe("extractLabGroups", () => {
  test("parses status, cohorts (latest wins), and project groups", () => {
    const parsed = extractLabGroups([
      "/lab-member/master",
      "/lab-member/alumni",
      "/lab-member/112",
      "/lab-member/114",
      "/winlab-projects/carrel",
      "/system",
    ])
    expect(parsed.currentStatus).toBe("alumni")
    expect(parsed.currentCohort).toBe(114)
    expect(parsed.cohorts).toEqual([114, 112])
    expect(parsed.projectGroups).toEqual(["carrel"])
  })
})

describe("planLabGroupTransition", () => {
  test("graduation to alumni preserves existing cohort group", () => {
    const plan = planLabGroupTransition({
      currentPaths: ["/lab-member/master", "/lab-member/113"],
      targetStatus: "alumni",
    })
    expect(plan.joins).toEqual(["/lab-member/alumni"])
    expect(plan.leaves).toEqual(["/lab-member/master"])
    expect(plan.beforeStatus).toBe("master")
    expect(plan.afterStatus).toBe("alumni")
    expect(plan.beforeCohort).toBe(113)
    expect(plan.afterCohort).toBe(113)
    expect(plan.changed).toBe(true)
  })

  test("master -> doctoral replaces status and replaces old cohort with new cohort", () => {
    const plan = planLabGroupTransition({
      currentPaths: ["/lab-member/master", "/lab-member/113"],
      targetStatus: "doctoral",
      targetCohort: 115,
    })
    expect(plan.joins).toEqual(["/lab-member/doctoral", "/lab-member/115"])
    expect(plan.leaves).toEqual(["/lab-member/master", "/lab-member/113"])
    expect(plan.afterCohort).toBe(115)
    expect(plan.changed).toBe(true)
  })

  test("clears multiple stale status groups and supports clearing cohort", () => {
    const plan = planLabGroupTransition({
      currentPaths: [
        "/lab-member/undergrad",
        "/lab-member/master",
        "/lab-member/114",
      ],
      targetStatus: "assistant",
      targetCohort: null,
    })
    expect(plan.joins).toEqual(["/lab-member/assistant"])
    expect(plan.leaves).toEqual([
      "/lab-member/undergrad",
      "/lab-member/master",
      "/lab-member/114",
    ])
    expect(plan.afterCohort).toBeNull()
  })

  test("no-op when already in target groups", () => {
    const plan = planLabGroupTransition({
      currentPaths: ["/lab-member/doctoral", "/lab-member/115"],
      targetStatus: "doctoral",
      targetCohort: 115,
    })
    expect(plan.joins).toEqual([])
    expect(plan.leaves).toEqual([])
    expect(plan.changed).toBe(false)
  })
})

describe("isOffboardingComplete", () => {
  test("true when empty or every item is done/kept", () => {
    expect(isOffboardingComplete([])).toBe(true)
    expect(isOffboardingComplete(["done", "kept"])).toBe(true)
    expect(isOffboardingComplete(["done", "pending"])).toBe(false)
    expect(isOffboardingComplete(["done", "failed"])).toBe(false)
  })
})
