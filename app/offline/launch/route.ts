import { background, firstPaint, followTheme } from "@/lib/theme-color"

// What the installed app shows the moment it opens (issue 518): the page's
// color and the outline of the home page, kept on the device by public/sw.js
// and the same for everyone. It needs no other file. As soon as it is on
// screen it goes to the real page; the browser keeps it up until that page
// paints.
export const dynamic = "force-static"

const line = { light: "rgb(0 0 0 / 8%)", dark: "rgb(255 255 255 / 9%)" }

const html = `<!doctype html>
<html lang="zh-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>WinLab</title>
<style>${firstPaint}
:root{--line:${line.light};--text:${background.dark}}
@media(prefers-color-scheme:dark){html:not(.light){--line:${line.dark};--text:${background.light}}}
html.dark{--line:${line.dark};--text:${background.light}}
body{margin:0;font:16px/24px system-ui,sans-serif;color:var(--text)}
b{position:fixed;top:16px;left:16px;font-weight:400}
main{max-width:848px;margin:0 auto;padding:96px 24px 0}
i{display:block;border-radius:12px;background:var(--line)}
@media(prefers-reduced-motion:no-preference){main{animation:wait 1.6s ease-in-out .6s infinite alternate}}
@keyframes wait{to{opacity:.45}}
</style>
<script>${followTheme}
try{const t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.classList.add(t)}catch{}</script>
</head>
<body>
<b>WinLab</b>
<main role="status" aria-label="載入中">
<i style="width:112px;height:32px"></i>
<i style="height:48px;margin-top:48px"></i>
<i style="width:60%;height:24px;margin-top:48px"></i>
<i style="height:120px;margin-top:24px"></i>
</main>
<script>
// Two frames, so this page is painted before it is replaced. Opened twice in
// a row it goes to an address the worker always gets from the network.
requestAnimationFrame(()=>requestAnimationFrame(()=>{
let again=false
try{const k="portal:launch",was=JSON.parse(sessionStorage.getItem(k)||"null");again=!!was&&Date.now()-was.origin<15000
sessionStorage.setItem(k,JSON.stringify({origin:performance.timeOrigin,shell:Math.round(performance.now())}))}catch{}
location.replace(again?"/?again":"/")
}))
</script>
</body>
</html>`

export const GET = () =>
  new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
  })
