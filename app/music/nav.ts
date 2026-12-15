export const musicPage = {
  label: "Music",
  href: "/music",
  tip: "實驗室 HomePod 點歌",
}

/** The sections /music?open= can open, each also its id on the page. The
 * addresses of the pages they used to be redirect here (next.config.ts). */
export const sections = ["queue", "liked", "playlists", "played"] as const
export type Section = (typeof sections)[number]
