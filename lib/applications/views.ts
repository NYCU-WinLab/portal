// Plain data returned to pages and MCP; every time is an ISO string.
import type {
  ActorKind,
  ApplicationStatus,
  EventKind,
  LabStatus,
  RequestedStatus,
  StepName,
} from "./domain/constants"
import type { InviteStatus } from "./domain/invite"

export type ProfileView = {
  username: string
  chineseName: string
  firstName: string
  lastName: string
  studentId: string | null
  birthday: string
  phone: string
  nycuEmail: string | null
  department: string
  /** Exactly one of lineUrl and lineId is set. */
  lineUrl: string | null
  lineId: string | null
}
export type ChangeRequestView = {
  note: string | null
  dueAt: string
  expired: boolean
}
export type OkResult = { ok: true }
export type ConfirmResult =
  { ok: true; already: boolean } | { ok: false; code: "already_applied" }
export type ConfirmSummaryView = {
  chineseName: string
  firstName: string
  lastName: string
  studentId: string | null
  department: string
  requestedStatus: RequestedStatus
  username: string
  phoneLast3: string
  confirmed: boolean
}
export type ApplicationStatusView = {
  status: ApplicationStatus
  submittedAt: string
  verifiedAt: string | null
  reviewedAt: string | null
  closedAt: string | null
  changeRequest: ChangeRequestView | null
  closure:
    | { kind: "rejected"; note: string | null }
    | { kind: "has_account" }
    | { kind: "withdrawn" }
    | null
}
export type EditView = {
  profile: ProfileView
  requestedStatus: RequestedStatus
  changeRequest: ChangeRequestView
}
export type WithdrawResult = { ok: true; status: "withdrawn" }
export type MutationResult = { ok: true; version: number }
export type ReviewItem = {
  id: string
  status: ApplicationStatus
  version: number
  email: string | null
  requestedStatus: RequestedStatus
  profile: ProfileView | null
  submittedAt: string
  verifiedAt: string | null
  closedAt: string | null
  reviewNote: string | null
  /** The invite the application came from; null for one that had none. */
  invite: { name: string | null; createdBy: string | null } | null
  defaults: { labStatus: LabStatus; cohort: number; mailGroups: string[] }
  assignableStatuses: LabStatus[]
  assignment: {
    status: LabStatus
    cohort: number
    username: string
    mailGroups: {
      groupId: string
      address: string | null
      addedAt: string | null
    }[]
  } | null
  usernameTaken: boolean | null
  changeRequest: ChangeRequestView | null
  provisioning: {
    attempts: number
    nextAt: string
    error: string | null
    blockedAt: string | null
    startedAt: string
    finishedAt: string | null
    steps: { name: StepName; completedAt: string }[]
  } | null
  history: {
    id: string
    status: ApplicationStatus
    createdAt: string
    closedAt: string | null
  }[]
  events: {
    id: number
    kind: EventKind
    actorKind: ActorKind
    actorId: string | null
    changes: Record<string, unknown> | null
    at: string
  }[]
}
export type SettingsView = {
  notifiees: { userId: string; name: string; email: string }[]
  mailGroups: { groupId: string; address: string | null }[]
  /** Groups the actor may turn on as defaults: managed by them, not on yet. */
  offerableGroups: { groupId: string; address: string }[]
  warnings: { noProcessors: boolean; noNotifiees: boolean }
}

export type InviteView = {
  id: string
  name: string | null
  createdBy: string | null
  createdAt: string
  expiresAt: string
  usedAt: string | null
  usedByApplicationId: string | null
  revokedAt: string | null
  revokedBy: string | null
  status: InviteStatus
}

export type CreatedInviteView = { id: string; link: string; expiresAt: string }

export type InviteForApplicantView = { name: string; expiresAt: string }
