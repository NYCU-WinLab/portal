/** Whether this page runs as the app on a home screen, not in a browser tab. */
export const installedApp = () =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as { standalone?: boolean }).standalone === true
