"use server"

import { revalidatePath } from "next/cache"

import { errorMessage, runAction } from "@/lib/actions/define"
import {
  batchUpdateMemberStatus,
  executeOffboardingItem,
  inspectMemberOffboarding,
  resolveOffboardingItem,
  setOffboardingMailRule,
  updateMemberStatus,
} from "@/lib/actions/member-lifecycle"
import { requireActor } from "@/lib/auth/session"
import type { LabStatus } from "@/lib/keycloak"

export async function inspectMemberOffboardingAction(keycloakId: string) {
  const actor = await requireActor("/members")
  try {
    const data = await runAction(inspectMemberOffboarding, actor, {
      keycloakId,
    })
    return { ok: true as const, data }
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) }
  }
}

export async function updateMemberStatusAction(input: {
  keycloakId: string
  status: LabStatus
  cohort?: number | null
  note?: string
  createOffboarding?: boolean
  addToPresenters?: boolean
  executeItems?: { kind: string; targetKey: string }[]
}) {
  const actor = await requireActor("/members")
  try {
    const data = await runAction(updateMemberStatus, actor, input)
    revalidatePath("/members")
    revalidatePath("/members/offboarding")
    revalidatePath("/members/changes")
    return { ok: true as const, data }
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) }
  }
}

export async function batchUpdateMemberStatusAction(input: {
  keycloakIds: string[]
  status: LabStatus
  cohort?: number | null
  note?: string
  createOffboarding?: boolean
}) {
  const actor = await requireActor("/members")
  try {
    const data = await runAction(batchUpdateMemberStatus, actor, input)
    revalidatePath("/members")
    revalidatePath("/members/offboarding")
    revalidatePath("/members/changes")
    return { ok: true as const, data }
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) }
  }
}

export async function executeOffboardingItemAction(itemId: string) {
  const actor = await requireActor("/members/offboarding")
  try {
    const data = await runAction(executeOffboardingItem, actor, { itemId })
    revalidatePath("/members/offboarding")
    revalidatePath("/members")
    return { ok: true as const, data }
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) }
  }
}

export async function resolveOffboardingItemAction(
  itemId: string,
  status: "kept" | "done" | "pending"
) {
  const actor = await requireActor("/members/offboarding")
  try {
    const data = await runAction(resolveOffboardingItem, actor, {
      itemId,
      status,
    })
    revalidatePath("/members/offboarding")
    revalidatePath("/members")
    return { ok: true as const, data }
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) }
  }
}

export async function setOffboardingMailRuleAction(
  groupId: string,
  action: "remove" | "add" | null
) {
  const actor = await requireActor("/members/offboarding")
  try {
    const data = await runAction(setOffboardingMailRule, actor, {
      groupId,
      action,
    })
    revalidatePath("/members/offboarding")
    return { ok: true as const, data }
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) }
  }
}
