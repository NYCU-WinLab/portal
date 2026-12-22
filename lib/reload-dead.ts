// A build file that does not arrive (its build was just replaced) leaves a
// blank or dead page, so the page loads again: at once, then after 5 seconds
// (the server may still be starting), then no more for a minute.
// Not for code a working page can do without (loadExtra): that page may hold
// typed text, and lib/new-version.ts takes the new build when it is free.
export const reloadDead = `(()=>{const again=()=>{if(window.portalExtra)return;const k="portal:reloaded";let n=0;try{const w=JSON.parse(sessionStorage.getItem(k)||"null");if(w&&Date.now()-w.at<60000)n=w.n;if(n>1||again.on)return;again.on=1;sessionStorage.setItem(k,JSON.stringify({at:Date.now(),n:n+1}))}catch{return}setTimeout(()=>location.reload(),n*5000)};addEventListener("error",e=>{const t=e.target,u=t&&(t.src||t.href);if(typeof u==="string"&&u.includes("/_next/static/")&&(t.tagName==="SCRIPT"||t.tagName==="LINK"&&t.rel==="stylesheet"))again()},true);addEventListener("unhandledrejection",e=>{if(e.reason&&e.reason.name==="ChunkLoadError")again()})})()`

declare global {
  interface Window {
    /** How many loads are running that the page can do without. */
    portalExtra?: number
  }
}

// The first missing file ends the load; the others, and one more try of each,
// fail after it.
const LATE_MS = 10_000

/** Loads code the page can do without: when it is gone, the caller says so
 * and the page stays as it is. */
export async function loadExtra<T>(load: () => Promise<T>): Promise<T> {
  const add = (n: number) => {
    window.portalExtra = (window.portalExtra ?? 0) + n
  }
  add(1)
  try {
    const loaded = await load()
    add(-1)
    return loaded
  } catch (error) {
    setTimeout(() => add(-1), LATE_MS)
    throw error
  }
}
