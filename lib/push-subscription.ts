// The one place that asks the browser for this device's push subscription.
// Playwright's WebKit (27.2 on Linux) hangs the whole page in
// getSubscription(), where no push service exists, so the browser is asked
// only once the member has allowed notifications: before that there can be no
// subscription anyway. Never throws.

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
