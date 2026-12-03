import { INVITE_VERIFY_MAIL_LIMIT, LIMITS } from "./constants"
import { ApplicationRefusal } from "./refusal"
import type { TokenHash } from "./values"

export type InviteStatus = "active" | "used" | "expired" | "revoked"

export const InviteName = {
  parse(raw: string): string {
    const name = raw.trim()
    if (name.length < 1 || name.length > LIMITS.inviteName)
      throw new ApplicationRefusal("invalid_input", "invite_name")
    return name
  },
}

export type InviteSnapshot = {
  id: string
  name: string | null
  tokenHash: TokenHash
  createdBy: string | null
  createdAt: Date
  expiresAt: Date
  usedAt: Date | null
  usedByApplicationId: string | null
  revokedAt: Date | null
  revokedBy: string | null
  submitCount: number
}

/** An admin's one-time invitation to apply. Immutable: commands return a new one. */
export class LabApplicationInvite {
  private constructor(readonly snapshot: Readonly<InviteSnapshot>) {
    Object.freeze(this)
  }

  static create(i: {
    id: string
    name: string
    tokenHash: TokenHash
    createdBy: string
    now: Date
    expiresAt: Date
  }): LabApplicationInvite {
    return new LabApplicationInvite({
      id: i.id,
      name: InviteName.parse(i.name),
      tokenHash: i.tokenHash,
      createdBy: i.createdBy,
      createdAt: i.now,
      expiresAt: i.expiresAt,
      usedAt: null,
      usedByApplicationId: null,
      revokedAt: null,
      revokedBy: null,
      submitCount: 0,
    })
  }

  static restore(s: InviteSnapshot): LabApplicationInvite {
    return new LabApplicationInvite({ ...s })
  }

  get id() {
    return this.snapshot.id
  }
  get name() {
    return this.snapshot.name
  }
  get tokenHash() {
    return this.snapshot.tokenHash
  }
  get submitCount() {
    return this.snapshot.submitCount
  }

  /** used > revoked > expired > active */
  status(now: Date): InviteStatus {
    const s = this.snapshot
    if (s.usedAt) return "used"
    if (s.revokedAt) return "revoked"
    if (now.getTime() >= s.expiresAt.getTime()) return "expired"
    return "active"
  }

  valid(now: Date): boolean {
    return this.status(now) === "active"
  }

  canMailVerify(): boolean {
    return this.snapshot.submitCount < INVITE_VERIFY_MAIL_LIMIT
  }

  countVerifyMail(): LabApplicationInvite {
    return this.with({ submitCount: this.snapshot.submitCount + 1 })
  }

  /**
   * Confirming does not look at expiry: the verify token's own validity is
   * the time bound once an application was submitted with the invite.
   */
  usableForConfirm(): boolean {
    return !this.snapshot.usedAt && !this.snapshot.revokedAt
  }

  use(applicationId: string, now: Date): LabApplicationInvite {
    if (!this.usableForConfirm()) throw new ApplicationRefusal("link_invalid")
    return this.with({ usedAt: now, usedByApplicationId: applicationId })
  }

  /** null = unchanged (already revoked). */
  revoke(by: string, now: Date): LabApplicationInvite | null {
    if (this.snapshot.usedAt) throw new ApplicationRefusal("wrong_state")
    if (this.snapshot.revokedAt) return null
    return this.with({ revokedAt: now, revokedBy: by })
  }

  private with(patch: Partial<InviteSnapshot>): LabApplicationInvite {
    return new LabApplicationInvite({ ...this.snapshot, ...patch })
  }
}
