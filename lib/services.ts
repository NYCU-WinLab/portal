// Services in groups, each group in alphabetical order. A service with
// admin shows only to that app's admins. An href that starts
// with https is another lab service: it gets the ↗ mark and opens in a new
// tab.
import type { AdminApp } from "@/lib/apps"

export type Service = {
  /** Stable id, stored in home_pins. */
  key: string
  label: string
  name: string
  emoji: string
  href: string
  /** Shown only to this app's admins: the app has nothing for others. */
  admin?: AdminApp
}

export const serviceGroups: { title: string; apps: Service[] }[] = [
  {
    title: "日常",
    apps: [
      {
        key: "bento",
        label: "Bento",
        name: "便當",
        emoji: "🍱",
        href: "/bento",
      },
      {
        key: "bulletin",
        label: "Bulletin",
        name: "公告",
        emoji: "📢",
        href: "/bulletin",
      },
      {
        key: "calendar",
        label: "Calendar",
        name: "行事曆",
        emoji: "📅",
        href: "/calendar",
      },
      {
        key: "changelog",
        label: "Changelog",
        name: "版本更新",
        emoji: "🆕",
        href: "/changelog",
      },
      { key: "door", label: "Door", name: "門禁", emoji: "🚪", href: "/door" },
      {
        key: "gallery",
        label: "Gallery",
        name: "相簿",
        emoji: "🖼️",
        href: "/gallery",
      },
      {
        key: "games",
        label: "Games",
        name: "遊戲",
        emoji: "🎮",
        href: "/games",
      },
      {
        key: "inbox",
        label: "Inbox",
        name: "收件匣",
        emoji: "📥",
        href: "/inbox",
      },
      {
        key: "leave",
        label: "Leave",
        name: "請假",
        emoji: "🏖️",
        href: "/leave",
      },
      {
        key: "members",
        label: "Members",
        name: "成員",
        emoji: "📇",
        href: "/members",
      },
      {
        key: "meet",
        label: "Meet",
        name: "視訊會議",
        emoji: "📹",
        href: "https://meet.winlab.tw",
      },
      {
        key: "meetings",
        label: "Meetings",
        name: "會議",
        emoji: "🗓️",
        href: "/meetings",
      },
      {
        key: "music",
        label: "Music",
        name: "點歌",
        emoji: "🎵",
        href: "/music",
      },
      {
        key: "stanny",
        label: "Stanny",
        name: "語音助理",
        emoji: "🎙️",
        href: "/stanny",
      },
      {
        key: "website",
        label: "Website",
        name: "官網",
        emoji: "🌐",
        href: "https://www.winlab.tw",
      },
    ],
  },
  {
    title: "行政",
    apps: [
      {
        key: "approve",
        label: "Approve",
        name: "簽核",
        emoji: "✍️",
        href: "/approve",
      },
      {
        key: "assets",
        label: "Assets",
        name: "財產",
        emoji: "🏷️",
        href: "/assets",
        admin: "assets",
      },
      {
        key: "receipts",
        label: "Receipts",
        name: "收據",
        emoji: "🧾",
        href: "/receipts",
        admin: "receipts",
      },
      {
        key: "reimburse",
        label: "Reimburse",
        name: "記帳",
        emoji: "💰",
        href: "/reimburse",
        admin: "reimburse",
      },
      {
        key: "trip",
        label: "Trip",
        name: "出差文件",
        emoji: "✈️",
        href: "/trip",
      },
    ],
  },
  {
    title: "帳號",
    apps: [
      {
        key: "admins",
        label: "Admins",
        name: "管理員",
        emoji: "🛡️",
        href: "/admins",
      },
      {
        key: "api-keys",
        label: "API Keys",
        name: "API 金鑰",
        emoji: "🔑",
        href: "/api-keys",
      },
      {
        key: "applications",
        label: "Applications",
        name: "帳號申請",
        emoji: "📝",
        href: "/applications",
        admin: "accounts",
      },
      {
        key: "developers",
        label: "Developers",
        name: "開發者應用",
        emoji: "🧩",
        href: "/developers",
      },
      {
        key: "groups",
        label: "Groups",
        name: "群組信",
        emoji: "👥",
        href: "/groups",
      },
      {
        key: "keys",
        label: "Keys",
        name: "SSH 金鑰",
        emoji: "🗝️",
        href: "/keys",
      },
      {
        key: "profile",
        label: "Profile",
        name: "個人資料",
        emoji: "👤",
        href: "/profile",
      },
    ],
  },
  {
    title: "工具",
    apps: [
      {
        key: "aintern",
        label: "AIntern",
        name: "AI 實習生",
        emoji: "🧑‍💻",
        href: "https://aintern.winlab.tw",
      },
      {
        key: "carrel",
        label: "Carrel",
        name: "虛擬機",
        emoji: "🖥️",
        href: "https://carrel.winlab.tw",
      },
      {
        key: "cloud",
        label: "Cloud",
        name: "雲端檔案",
        emoji: "📁",
        href: "/cloud",
      },
      {
        key: "github",
        label: "GitHub",
        name: "程式碼",
        emoji: "🐙",
        href: "https://github.com/NYCU-WinLab",
      },
      {
        key: "gitlab",
        label: "GitLab",
        name: "程式碼",
        emoji: "🦊",
        href: "https://gitlab.winlab.tw",
      },
      {
        key: "harbor",
        label: "Harbor",
        name: "映像倉庫",
        emoji: "📦",
        href: "https://harbor.winlab.tw",
      },
      {
        key: "llm",
        label: "LLM",
        name: "語言模型",
        emoji: "🤖",
        href: "https://llm.winlab.tw",
      },
      {
        key: "nextcloud",
        label: "Nextcloud",
        name: "雲端硬碟",
        emoji: "☁️",
        href: "https://nextcloud.winlab.tw",
      },
      {
        key: "transcribe",
        label: "Transcribe",
        name: "逐字稿",
        emoji: "📝",
        href: "https://transcribe.winlab.tw",
      },
      {
        key: "tts",
        label: "TTS",
        name: "語音合成",
        emoji: "🗣️",
        href: "https://tts.winlab.tw",
      },
      {
        key: "video",
        label: "Video",
        name: "影片",
        emoji: "🎬",
        href: "https://video.winlab.tw",
      },
      {
        key: "viewer",
        label: "Viewer",
        name: "文件共讀",
        emoji: "📄",
        href: "https://viewer.winlab.tw",
      },
      {
        key: "wiki",
        label: "Wiki",
        name: "文件庫",
        emoji: "📚",
        href: "/wiki",
      },
    ],
  },
]

export const services = serviceGroups.flatMap((group) => group.apps)

export const isServiceKey = (key: string) =>
  services.some((service) => service.key === key)
