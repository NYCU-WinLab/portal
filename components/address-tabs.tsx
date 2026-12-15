"use client"

import * as React from "react"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

export type AddressTab = {
  value: string
  label: string
  content: React.ReactNode
}

/** The tab a page opens on: ?tab= when it names one, else the first. */
export function pickTab(tabs: readonly { value: string }[], asked?: string) {
  return tabs.find((tab) => tab.value === asked)?.value ?? tabs[0].value
}

// The parts of a settings page. The address follows the tab, so a link can
// open one and a reload stays on it.
export function AddressTabs({
  tabs,
  initial,
}: {
  tabs: AddressTab[]
  initial: string
}) {
  return (
    <Tabs
      defaultValue={initial}
      onValueChange={(tab) =>
        window.history.replaceState(null, "", `?tab=${tab}`)
      }
    >
      <TabsList className="w-full md:w-96">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value}>
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value}>
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  )
}
