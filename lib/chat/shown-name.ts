/** The name fields a chat read returns (lib/actions/chat-names.ts). */
export type ChatNames = {
  name: string
  display_name: string
  nickname: string | null
  owner: string | null
}

/** Those fields as the name line and the blocks built on it take them. */
export const shownName = (n: ChatNames) => ({
  name: n.display_name,
  original: n.nickname ? n.name : null,
  agent: n.owner === null ? undefined : { owner: n.owner },
})

/** How a member's dm with themselves is named beside their name. */
export const SELF_NOTE = "自己"
