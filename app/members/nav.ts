export const membersPage = {
  label: "Members",
  href: "/members",
  tip: "成員通訊錄",
}

export const membersNav = [
  {
    label: "通訊錄",
    href: "/members",
    tip: "成員通訊錄",
  },
  {
    label: "離校進度",
    href: "/members/offboarding",
    tip: "畢業離校待辦清單",
    admin: ["accounts", "portal", "door", "meetings"] as const,
  },
  {
    label: "異動紀錄",
    href: "/members/changes",
    tip: "成員狀態與學年度變更紀錄",
    admin: ["accounts", "portal"] as const,
  },
]
