"use client"

import { MessageSquareIcon } from "lucide-react"
import * as React from "react"

import { AppShell } from "@/components/app-shell"
import {
  ChannelItem,
  ChannelList,
  ChannelSection,
} from "@/components/channel-list"
import { ChatLayout, ChatPane } from "@/components/chat-layout"
import { Composer } from "@/components/composer"
import { DayDivider, Message, MessageList } from "@/components/message-list"
import { Button } from "@/components/ui/button"
import { keptChannels, type OfflineChannel, wait } from "@/lib/offline"

import { Body, day, dayLabel, stamp } from "../chat/[id]/text"
import { WaitingMessages } from "../chat/[id]/waiting"

// The address stays the one that failed (/chat/<id>), so a reload with a
// network opens the real page.
export function OfflineChat() {
  const [channels, setChannels] = React.useState<OfflineChannel[] | null>(null)
  const [path, setPath] = React.useState("")
  React.useEffect(() => {
    void keptChannels()
      .catch(() => [])
      .then((kept) => {
        setPath(location.pathname)
        setChannels(kept)
      })
    const back = () => location.reload()
    addEventListener("online", back)
    return () => removeEventListener("online", back)
  }, [])
  const current = channels?.find((c) => path === `/chat/${c.id}`)
  return (
    <AppShell
      layout="fill"
      breadcrumb={[
        { label: "WinLab", href: "/", tip: "所有服務" },
        { label: "離線", href: "/chat", tip: "離線" },
      ]}
    >
      {channels && (
        <ChatLayout
          view={current ? "conversation" : "channels"}
          channels={
            <ChannelList>
              <ChannelSection title="對話">
                {channels.map((c) => (
                  <ChannelItem
                    key={c.id}
                    href={`/chat/${c.id}`}
                    icon={<MessageSquareIcon />}
                    label={c.title}
                    current={c === current}
                  />
                ))}
                {channels.length === 0 && (
                  <li className="px-3 py-2 text-muted-foreground">
                    這台還沒有存下的對話
                  </li>
                )}
              </ChannelSection>
              <Button variant="outline" onClick={() => location.reload()}>
                重試
              </Button>
            </ChannelList>
          }
        >
          {current && (
            <ChatPane title={current.title}>
              <MessageList>
                {current.messages.map((m, i) => {
                  const prev = current.messages[i - 1]
                  return (
                    <React.Fragment key={m.id}>
                      {(!prev || day(prev.at) !== day(m.at)) && (
                        <DayDivider>{dayLabel(m.at)}</DayDivider>
                      )}
                      <Message
                        author={m.author}
                        time={stamp(m.at)}
                        dateTime={m.at}
                        title={m.title ?? undefined}
                      >
                        <Body text={m.body} />
                      </Message>
                    </React.Fragment>
                  )
                })}
                <WaitingMessages channelId={current.id} />
              </MessageList>
              {current.canSend && (
                <Composer
                  placeholder={current.placeholder}
                  mentions={[]}
                  onSend={async (body) => {
                    await wait(null, {
                      ref: crypto.randomUUID(),
                      channelId: current.id,
                      body,
                      at: new Date().toISOString(),
                    })
                    return true
                  }}
                />
              )}
            </ChatPane>
          )}
        </ChatLayout>
      )}
    </AppShell>
  )
}
