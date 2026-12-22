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
  const [{ cas }, { services }] = await Promise.all([
    runAction(listMySshCas, actor, {}),
    runAction(listMySshKeys, actor, {}),
  ])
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
                <span className="text-muted-foreground">{ca.description}</span>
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
                {ca.expires_at && (
                  <KeyField label="到期" wrap>
                    {day(new Date(ca.expires_at))}
                    {ca.status === "active" && "，登入 Portal 會自動延長"}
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
      <p className="max-w-prose text-muted-foreground">
        Portal 看不到 CA 簽了哪些憑證。主機的登入紀錄會寫 CA 指紋和憑證的 Key
        ID。
      </p>
      <p className="max-w-prose text-muted-foreground">
        拿掉 CA 後，主機下次讀名單就不收它簽的憑證，通常 1 分鐘內。主機連不到
        Portal 時會先用舊名單，最久 1 天。已經連上的不會斷。
      </p>
    </section>
  )
}
