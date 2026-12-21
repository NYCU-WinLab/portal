import { PageHeader, SectionHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"

// What the lab's cloud promises its members: one short page, kept in step
// with how the portal really runs (issue 728).

export const metadata = { title: "服務說明" }

const sections = [
  {
    title: "服務承諾",
    items: [
      "Portal 與 /cloud 由實驗室自己維運，沒有合約保證的可用率。",
      "目標是每月可用率 95% 以上，不含事先公告的維護。",
      "支援時間：平日白天，由實驗室管理員處理；夜間與假日盡力而為。",
      "服務中斷時，已上傳的檔案不會因此消失，恢復後照常使用。",
    ],
  },
  {
    title: "中斷公告",
    items: [
      "計畫內的維護，會先在 Portal 的公告與實驗室聊天室通知。",
      "Portal 打不開時，管理員會在實驗室聊天室與 winlab@winlab.tw 通知。",
    ],
  },
  {
    title: "資安事件",
    items: [
      "管理員發現事件後，先隔離受影響的服務，查明範圍，再修復。",
      "如果成員的資料外洩，實驗室會直接寄信給受影響的成員，說明哪些資料、何時發生、已採取的措施，以及成員該做什麼。",
      "通知會盡快寄出，查明範圍後不拖延。",
      "成員發現可疑情形，請寫信到 winlab@winlab.tw。",
    ],
  },
  {
    title: "資料在哪裡",
    items: [
      "成員資料與 /cloud 的檔案都放在實驗室自己的伺服器。",
      "資料庫與檔案有備份，備份也放在實驗室自己管理的設備。",
      "在 /cloud 刪除的檔案先進垃圾桶，保留 30 天，之後永久刪除。",
    ],
  },
  {
    title: "哪些第三方會碰到資料",
    items: [
      "Keycloak：實驗室自己架設，負責登入。",
      "Google Workspace：Portal 寄出的信件經它送出；成員自己連結行事曆時，Portal 讀取行事曆活動（見隱私權頁）。",
      "Apple：iPhone app 的推播代碼與通知。",
      "除此之外，資料不提供給實驗室以外的人。",
    ],
  },
  {
    title: "實驗室與成員各做什麼",
    items: [
      "實驗室：維運服務、備份、修補漏洞、公告中斷、通知外洩。",
      "成員：保管自己的帳號與密碼，不與他人共用；",
      "不要把不屬於實驗室工作的資料放在 /cloud；",
      "分享連結只給需要的人，用完就停止分享；",
      "離開裝置時登出，發現異常立刻通報。",
    ],
  },
]

const english = [
  "Availability: the lab runs the portal and /cloud itself, with no contractual guarantee. The target is 95% a month, not counting announced maintenance. Support is on weekdays in the daytime; nights and holidays are best effort. Files already uploaded are not lost in an outage.",
  "Outages: planned maintenance is announced beforehand in the portal and the lab chat. An unplanned outage is announced in the lab chat and by mail to winlab@winlab.tw.",
  "Incidents: the admins contain the affected service, find the scope, then fix it. If a member's data is breached, the lab mails each affected member directly: what data, when, what was done, and what the member should do. The mail goes out as soon as the scope is known.",
  "Data location: member data and /cloud files are on the lab's own servers, and so are their backups. A file deleted in /cloud stays in the trash for 30 days, then is removed for good.",
  "Third parties: Keycloak (run by the lab, sign-in), Google Workspace (outgoing mail, and the calendar a member chooses to link) and Apple (push notifications for the iPhone app). Data is not given to anyone else.",
  "Duties: the lab runs the service, backs it up, patches it, announces outages and notifies breaches. Members keep their own account and password to themselves, keep non-lab data out of /cloud, share links only with those who need them, sign out on shared devices and report anything odd.",
]

export default function ServicePage() {
  return (
    <PortalShell>
      <div className="flex flex-col gap-12">
        <PageHeader title="服務說明" />
        {sections.map((section) => (
          <section key={section.title} className="flex flex-col gap-2">
            <SectionHeader title={section.title} />
            <ul className="flex flex-col gap-2">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
        <section lang="en" className="flex flex-col gap-2">
          <SectionHeader title="Service (English)" />
          <ul className="flex flex-col gap-2">
            {english.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>
    </PortalShell>
  )
}
