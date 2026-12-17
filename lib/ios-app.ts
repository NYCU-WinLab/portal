// The WinLab iPhone app (NYCU-WinLab/ios). Until it is on the App Store it
// installs from a TestFlight public link, which the portal shows only to
// signed-in members. Unset, nothing points at the app.
export const iosAppInstallUrl = () => process.env.IOS_APP_INSTALL_URL || null

/** The app's own URL scheme: opens the app on a conversation. A universal
 * link on portal.winlab.tw would not do here: Safari opens a link to the
 * site it is on as a page, never in the app. */
export const iosAppChatUrl = (channelId?: string) =>
  channelId ? `winlab://chat/${channelId}` : "winlab://chat"
