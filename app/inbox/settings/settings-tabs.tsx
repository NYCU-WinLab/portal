"use client"

import * as React from "react"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

import type { Tab } from "./tabs"

// The three parts of the chat settings. The address follows the tab, so a
// link can open one (/agents, the mails) and a reload stays on it.
export function SettingsTabs({
  initial,
  notify,
  agent,
  more,
}: {
  initial: Tab
} & Record<Tab, React.ReactNode>) {
  return (
    <Tabs
      defaultValue={initial}
      onValueChange={(tab) =>
        window.history.replaceState(null, "", `?tab=${tab}`)
      }
    >
      <TabsList className="w-full md:w-96">
        <TabsTrigger value="notify">通知</TabsTrigger>
        <TabsTrigger value="agent">Agent</TabsTrigger>
        <TabsTrigger value="more">進階</TabsTrigger>
      </TabsList>
      <TabsContent value="notify">{notify}</TabsContent>
      <TabsContent value="agent">{agent}</TabsContent>
      <TabsContent value="more">{more}</TabsContent>
    </Tabs>
  )
}
