// What each reaction looks like, in the order they are offered. Shared by
// the photo page's buttons and the wall's cards.
export const reactionEmoji = {
  like: "👍",
  love: "❤️",
  haha: "😂",
  wow: "😮",
  sad: "😢",
  angry: "😡",
  point: "👉👈",
  cheers: "🍻",
} as const
export type ReactionName = keyof typeof reactionEmoji

/** What each reaction is called, for screen readers and agents. */
export const reactionLabel: Record<ReactionName, string> = {
  like: "讚",
  love: "愛心",
  haha: "哈",
  wow: "哇",
  sad: "難過",
  angry: "生氣",
  point: "害羞",
  cheers: "乾杯",
}
