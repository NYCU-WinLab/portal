import { requireActor } from "@/lib/auth/session"

import { CloudScreen, protoProjects } from "../../screen"
import { ProtoPane } from "../proto"

export const dynamic = "force-dynamic"

// Prototype for issue 786, made-up data only.
export default async function Proto({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  await requireActor("/cloud")
  const { slug } = await params
  const archived = process.env.PROTO786_ARCHIVED === "1"
  if (slug === "archived")
    return (
      <CloudScreen place="archived">
        <ProtoPane
          trail={[{ name: "已封存", href: "/cloud/p786/archived" }]}
          mode="list"
          rows={[
            { id: "beta", name: "Beta 量測", kind: "folder", size: "38.2 GB", time: "今天 14:02" },
            { id: "delta", name: "Delta 舊案", kind: "folder", size: "112.5 GB", time: "2026/6/30" },
          ]}
        />
      </CloudScreen>
    )
  const p = protoProjects.find((x) => x.slug === slug) ?? {
    slug,
    name: "Delta 舊案",
  }
  const isArchived = slug === "delta" || (archived && slug === "beta")
  return (
    <CloudScreen place={isArchived ? "archived" : `p:${slug}`}>
      <ProtoPane
        trail={
          isArchived
            ? [
                { name: "已封存", href: "/cloud/p786/archived" },
                { name: p.name, href: `/cloud/p786/${slug}` },
              ]
            : [{ name: p.name, href: `/cloud/p786/${slug}` }]
        }
        mode={isArchived ? "archived" : "project"}
        name={p.name}
        rows={[
          { id: "1", name: "論文草稿", kind: "folder", time: "今天 10:12", by: "成員 A" },
          { id: "2", name: "量測資料", kind: "folder", time: "昨天 18:40", by: "成員 B" },
          { id: "3", name: "期中報告.pptx", kind: "file", size: "24.1 MB", time: "12/18 09:30", by: "成員 A" },
          { id: "4", name: "實驗紀錄.xlsx", kind: "file", size: "1.2 MB", time: "12/15 16:05", by: "成員 C" },
        ]}
      />
    </CloudScreen>
  )
}
