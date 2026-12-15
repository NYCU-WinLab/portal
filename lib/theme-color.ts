// The browser bar, the installed app's title bar, its launch screen and the
// first bytes of a page take a plain color, not a CSS variable: these are
// --background from app/globals.css in hex. The manifest
// (app/manifest.webmanifest) repeats the light one.
export const background = { light: "#fdfdfc", dark: "#0f0f0f" }

export const themeColor = [
  { media: "(prefers-color-scheme: light)", color: background.light },
  { media: "(prefers-color-scheme: dark)", color: background.dark },
]

// Inline in <head>, so the page has its color before the stylesheet arrives.
// The classes are next-themes' (a member's own choice beats the system's).
export const firstPaint = `html{background:${background.light}}@media(prefers-color-scheme:dark){html:not(.light){background:${background.dark}}}html.dark{background:${background.dark}}`
