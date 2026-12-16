// The one place that asks the browser for this device's push subscription.
// In Playwright's WebKit (27.2 on Linux) getSubscription() kills the page's
// process, so the browser is asked only once the member has allowed
// notifications: before that there can be no subscription anyway. A WebKit
// test that allows them: see Verify in CLAUDE.md. Never throws.

export const pushSupported = () =>
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window

export async function pushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported() || Notification.permission !== "granted") return null
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    // eslint-disable-next-line no-restricted-properties -- the guarded call
    return (await reg?.pushManager?.getSubscription()) ?? null
  } catch {
    return null
  }
}
