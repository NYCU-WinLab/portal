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

// A browser takes the first theme-color that fits the system's look, not the
// page's: a member with a light portal on a dark Mac got a black title bar.
// So once the page has its own theme class, a tag of that color goes first.
// Inline in <head>, before anything is drawn, and again on every switch. The
// hex is in capitals because React takes over a <meta> with the same name and
// content as one of its own (it ignores media), and then removes it.
export const followTheme = `(()=>{const c=${JSON.stringify(background).toUpperCase().replace("LIGHT", "light").replace("DARK", "dark")},r=document.documentElement,m=document.createElement("meta");m.name="theme-color";const f=()=>{const t=r.classList.contains("dark")?"dark":r.classList.contains("light")?"light":0;if(!t||(m.isConnected&&m.content===c[t]))return;m.content=c[t];document.head.prepend(m)};new MutationObserver(f).observe(r,{attributes:true,attributeFilter:["class"]});f()})()`
