import { Refusal } from "@/lib/refusal"

import { InviteName, LabApplicationInvite } from "../domain/invite"
import type { RetentionPolicy } from "../domain/policies"
import type {
  ApplicationStore,
  Clock,
  ProcessorAuthority,
  SettingsStore,
  TokenGenerator,
} from "../ports"
import type { CreatedInviteView, InviteView, OkResult } from "../views"
import { tokenLink } from "./mail-composer"

type Deps = {
  store: ApplicationStore
  authority: ProcessorAuthority
  settings: SettingsStore
  tokens: TokenGenerator
  retention: RetentionPolicy
  clock: Clock
  newId: () => string
}

/** Account admins' one-time invitations to apply. Only the token's hash is stored. */
export class InviteService {
  constructor(private readonly d: Deps) {}

  /** The link is returned here and nowhere else. */
  async create(
    actorUserId: string,
    rawName: string
  ): Promise<CreatedInviteView> {
    await this.requireAccountsAdmin(actorUserId)
    const name = InviteName.parse(rawName)
    // Read before the transaction: a second pooled connection inside it can exhaust the pool.
    const { url } = await this.d.settings.applySite()
    if (!url) throw new Refusal("申請網站網址尚未設定，請先到設定頁填寫")
    const now = this.d.clock.now()
    const { token, hash } = this.d.tokens.generate()
    const invite = LabApplicationInvite.create({
      id: this.d.newId(),
      name,
      tokenHash: hash,
      createdBy: actorUserId,
      now,
      expiresAt: this.d.retention.inviteExpiresAt(now),
    })
    await this.d.store.transaction((uow) => uow.insertInvite(invite))
    return {
      id: invite.id,
      link: tokenLink(url, "invite", token),
      expiresAt: invite.snapshot.expiresAt.toISOString(),
    }
  }

  async list(actorUserId: string): Promise<InviteView[]> {
    await this.requireAccountsAdmin(actorUserId)
    const now = this.d.clock.now()
    const invites = await this.d.store.reader.invites(
      this.d.retention.inviteListCutoff(now)
    )
    return invites.map((i) => {
      const s = i.snapshot
      return {
        id: s.id,
        name: s.name,
        createdBy: s.createdBy,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        usedAt: s.usedAt?.toISOString() ?? null,
        usedByApplicationId: s.usedByApplicationId,
        revokedAt: s.revokedAt?.toISOString() ?? null,
        revokedBy: s.revokedBy,
        status: i.status(now),
      }
    })
  }

  /** Repeating it leaves the same state; a used invite cannot be revoked (wrong_state). */
  async revoke(actorUserId: string, id: string): Promise<OkResult> {
    await this.requireAccountsAdmin(actorUserId)
    const now = this.d.clock.now()
    await this.d.store.transaction(async (uow) => {
      const invite = await uow.lockInvite(id)
      if (!invite) throw new Refusal("找不到這條申請邀請")
      const revoked = invite.revoke(actorUserId, now)
      if (revoked) await uow.saveInvite(revoked)
    })
    return { ok: true }
  }

  private async requireAccountsAdmin(userId: string): Promise<void> {
    if (!(await this.d.authority.isAccountsAdmin(userId)))
      throw new Refusal("只有審核帳號申請的人可以管理申請邀請")
  }
}
