import { notFound } from "next/navigation"

import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusTitle,
  FocusMeta,
} from "@/components/focus"
import { FieldList, FieldRow } from "@/components/field-list"
import { PageHeader, SectionHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { CodeBlock } from "@/components/ui/code-block"
import { isAdmin } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import {
  getDeveloperApp,
  getDeveloperIntegration,
} from "@/lib/actions/developers"
import { requireActor } from "@/lib/auth/session"
import { RESTRICTED, SCOPES, type Scope } from "@/lib/developers/policy"

import { developersNav, developersPage } from "../nav"
import { AppActions } from "./app-actions"
import { MoveToKeycloak } from "./move-to-keycloak"

export const dynamic = "force-dynamic"

const status: Record<string, string> = {
  pending: "審核中",
  approved: "已核准",
  rejected: "已拒絕",
}

export default async function DeveloperAppPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireActor(`/developers/${id}`)
  const found = await runAction(getDeveloperApp, actor, { id }).catch(
    () => null
  )
  if (!found) notFound()
  const { app, requests, activeGrants, movable } = found
  const [integration, admin] = await Promise.all([
    runAction(getDeveloperIntegration, actor, { id }),
    isAdmin(actor, "portal"),
  ])
  const pending = requests.some((r) => r.status === "pending")

  return (
    <PortalShell page={developersPage} nav={developersNav}>
      <div className="flex flex-col gap-12">
        <PageHeader
          title={app.name}
          actions={
            <AppActions
              app={{
                id: app.id,
                name: app.name,
                description: app.description,
                contact_email: app.contactEmail,
                privacy_url: app.privacyUrl,
                redirect_uris: app.redirectUris,
              }}
              confidential={app.clientType === "confidential"}
              enabled={app.enabled}
              mine={app.ownerId === actor.userId}
              admin={admin}
              canRequest={
                !pending &&
                !(app.keycloak ? RESTRICTED : ["name", "groups"]).every((s) =>
                  app.approvedScopes.includes(s)
                )
              }
              keycloak={app.keycloak}
            />
          }
        />
        <Focus>
          <FocusLabel>{app.enabled ? "啟用中" : "已停用"}</FocusLabel>
          <FocusTitle>
            {app.keycloak ? (
              <FocusHighlight>Keycloak 登入</FocusHighlight>
            ) : (
              <>
                <FocusHighlight>{activeGrants}</FocusHighlight> 人授權
              </>
            )}
          </FocusTitle>
          {pending && (
            <FocusMeta>
              <span>權限申請審核中</span>
            </FocusMeta>
          )}
        </Focus>
        {movable && (
          <MoveToKeycloak
            id={app.id}
            name={app.name}
            confidential={app.clientType === "confidential"}
          />
        )}
        <FieldList>
          <FieldRow label="Client ID">
            <span className="font-mono break-all select-all">{app.id}</span>
          </FieldRow>
          <FieldRow label="登入">
            {app.keycloak ? "Keycloak" : "Portal（舊）"}
          </FieldRow>
          <FieldRow label="類型">
            {app.clientType === "confidential" ? "confidential" : "public"}
          </FieldRow>
          <FieldRow label="狀態">{app.enabled ? "啟用" : "已停用"}</FieldRow>
          <FieldRow label="資料權限">
            {app.approvedScopes
              .map((s) => SCOPES[s as Scope]?.label ?? s)
              .join("、")}
          </FieldRow>
          {!app.keycloak && (
            <FieldRow label="目前授權">{activeGrants} 人</FieldRow>
          )}
          <FieldRow label="回呼網址">
            <span className="break-all">{app.redirectUris.join("、")}</span>
          </FieldRow>
        </FieldList>
        {requests.length > 0 && (
          <section className="flex flex-col gap-2">
            <SectionHeader title="權限申請" />
            <ul className="flex flex-col">
              {requests.map((r) => (
                <li
                  key={r.id}
                  className="flex min-h-14 items-center gap-4 border-b border-border py-2"
                >
                  <span className="shrink-0">
                    {r.scopes
                      .map((s) => SCOPES[s as Scope]?.label ?? s)
                      .join("、")}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {r.reviewNote ?? r.purpose}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {status[r.status] ?? r.status}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="flex flex-col gap-2">
          <SectionHeader title="串接方式" />
          <div className="flex flex-col gap-4">
            {integration.steps.map((step) => (
              <CodeBlock key={step.title} title={step.title} code={step.code} />
            ))}
          </div>
        </section>
        <section className="flex flex-col gap-2">
          <SectionHeader title="規則" />
          <ul className="flex flex-col gap-1 text-muted-foreground">
            {integration.rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </section>
      </div>
    </PortalShell>
  )
}
