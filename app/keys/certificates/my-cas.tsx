import Link from "next/link"

import { Badge } from "@/components/ui/badge"
import { runAction } from "@/lib/actions/define"
import type { Actor } from "@/lib/actions/define"
import { listMySshKeys } from "@/lib/actions/keys"
import { listMySshCas } from "@/lib/actions/ssh-cas"

import { KeyField } from "../key-field"
import { day } from "../nav"
import { CaForm, ConfirmCa, DeleteCa } from "./ca-forms"

/** The member's own CAs (issue 838): what each may do, and until when. */
export async function MyCas({ actor }: { actor: Actor }) {
  const [{ cas }, { services: all }] = await Promise.all([
    runAction(listMySshCas, actor, {}),
    runAction(listMySshKeys, actor, {}),
  ])
  const services = all.filter((service) => service.takesCa)
  const names = new Map(services.map(({ slug, name }) => [slug, name]))
  return (
    <section id="ca" className="flex scroll-mt-24 flex-col gap-2">
      <div className="flex min-h-10 items-center justify-between gap-4">
        <h2 className="text-muted-foreground">自己的 CA</h2>
        {services.length > 0 && <CaForm services={services} />}
      </div>
      <ul className="flex flex-col">
        {cas.map((ca) => (
          <li
            key={ca.id}
            className="flex flex-wrap items-center gap-4 border-b border-border py-3"
          >
            <div className="flex min-w-0 flex-1 basis-64 flex-col">
              <span className="flex min-w-0 items-center gap-3">
                <span className="truncate">{ca.label}</span>
                {ca.status === "waiting" && (
                  <Badge variant="warning">
                    {cas.some(
                      (one) =>
                        one.id !== ca.id && one.fingerprint === ca.fingerprint
                    )
                      ? "修改待確認"
                      : "待確認"}
                  </Badge>
                )}
                {ca.status === "expired" && (
                  <Badge variant="destructive">已到期</Badge>
                )}
              </span>
              {ca.description && (
                <span className="max-w-prose text-muted-foreground">
                  {ca.description}
                </span>
              )}
              <dl className="mt-3 flex flex-col gap-1">
                <KeyField label="Principal" wrap>
                  {ca.principals.join("、")}
                </KeyField>
                <KeyField label="來源" wrap>
                  {ca.source_addresses.join("、")}
                </KeyField>
                <KeyField label="服務" wrap>
                  {ca.services.map((slug) => names.get(slug)).join("、") ||
                    "無"}
                </KeyField>
                <KeyField label="指紋">
                  <span className="font-mono">{ca.fingerprint}</span>
                </KeyField>
                <KeyField label="憑證紀錄" wrap>
                  只在主機，Portal 看不到單張憑證
                </KeyField>
                <KeyField label="收回" wrap>
                  平常約 1 分鐘，主機連不上 Portal 時沒有上限
                </KeyField>
                {ca.expires_at && (
                  <KeyField label="到期" wrap>
                    {day(new Date(ca.expires_at))}
                  </KeyField>
                )}
              </dl>
            </div>
            <div className="flex gap-4">
              {ca.status !== "active" && (
                <ConfirmCa
                  id={ca.id}
                  label={ca.label}
                  verb={ca.status === "waiting" ? "確認" : "恢復"}
                />
              )}
              {ca.status !== "waiting" && (
                <CaForm ca={ca} services={services} />
              )}
              <DeleteCa id={ca.id} label={ca.label} />
            </div>
          </li>
        ))}
      </ul>
      <Link
        href="/wiki/infra/lab-ca#用自己的-ca"
        className="inline-flex min-h-10 items-center self-start underline underline-offset-4"
      >
        登入紀錄與收回時間
      </Link>
    </section>
  )
}
