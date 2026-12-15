/** The tab a settings page opens on: ?tab= when it names one, else the
 * first. Apart from AddressTabs, so a server page can call it. */
export function pickTab(tabs: readonly { value: string }[], asked?: string) {
  return tabs.find((tab) => tab.value === asked)?.value ?? tabs[0].value
}
