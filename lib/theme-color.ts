// The browser bar and the installed app's title bar take a plain color, not
// a CSS variable: these are --background from app/globals.css in hex. The
// manifest (app/manifest.webmanifest) repeats the light one.
export const themeColor = [
  { media: "(prefers-color-scheme: light)", color: "#fdfdfc" },
  { media: "(prefers-color-scheme: dark)", color: "#0f0f0f" },
]
