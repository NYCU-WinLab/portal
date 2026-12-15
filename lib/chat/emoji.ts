// Which text counts as a reaction (issue 567): one emoji of the Unicode
// recommended set (RGI), with skin tones, flags and joined sequences.

// Built from a string: the v flag is newer than the TypeScript target.
const RGI = new RegExp("^\\p{RGI_Emoji}$", "v")
const TEXT_BY_DEFAULT = /^(?=\p{Emoji})\P{Emoji_Presentation}$/u
const SKIN_TONE = /^\p{Emoji_Modifier}$/u
const VS16 = "️"

/** The one spelling an emoji is stored in, or null when the text is not a
 * single emoji. Clients disagree on the invisible "show as emoji" mark
 * (U+FE0F): without this ❤ and ❤️ would be two reactions. */
export function normalizeEmoji(text: string): string | null {
  const points = [...text.trim().replaceAll(VS16, "")]
  if (points.length === 0 || points.length > 16) return null
  const full = points
    .map((p, i) =>
      TEXT_BY_DEFAULT.test(p) && !SKIN_TONE.test(points[i + 1] ?? "")
        ? p + VS16
        : p
    )
    .join("")
  return RGI.test(full) ? full : null
}
