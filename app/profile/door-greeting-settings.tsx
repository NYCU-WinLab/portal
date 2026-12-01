"use client"

import * as React from "react"
import Link from "next/link"

import { FieldList, FieldRow } from "@/components/field-list"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { report } from "@/lib/report"

import { PlayButton, soundSrc } from "../door/sounds/play-button"
import { saveDoorSpeakName, saveDoorSuffix, saveDoorVoice } from "./actions"

// What the door says when the member comes in: the panel's suffix after
// their name, whether the door says "Hi <name>" first and in whose voice,
// and the playlist it picks a sound from (kept on /door/sounds).
export function DoorGreetingSettings({
  suffix,
  speakName,
  voice,
  voices,
  playlist,
}: {
  suffix: string | null
  speakName: boolean
  voice: string
  voices: { lab: string; voices: { username: string; name: string }[] }
  playlist: { id: string; version: string; label: string }[]
}) {
  const [text, setText] = React.useState(suffix ?? "")

  return (
    <FieldList>
      <FieldRow label="名字後面">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            report(saveDoorSuffix(text), "已儲存").catch(() => {})
          }}
        >
          <Input
            value={text}
            placeholder="！！"
            aria-label="名字後面"
            className="w-32"
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" variant="outline">
            儲存
          </Button>
        </form>
      </FieldRow>
      <FieldRow label="念我的名字">
        <Switch
          checked={speakName}
          aria-label="念我的名字"
          onCheckedChange={(checked) =>
            report(
              saveDoorSpeakName(checked),
              checked ? "開門會先念 Hi 你的名字" : "開門只播音效"
            ).catch(() => {})
          }
        />
      </FieldRow>
      {speakName && (
        <FieldRow label="念的聲音">
          <VoiceSelect voice={voice} voices={voices} />
        </FieldRow>
      )}
      <FieldRow label="開門音效">
        <div className="flex flex-col gap-2">
          {playlist.length === 0 ? (
            <span className="text-muted-foreground">實驗室預設</span>
          ) : (
            <ul className="flex flex-col">
              {playlist.map((sound) => (
                <li key={sound.id} className="flex items-center gap-2">
                  <PlayButton src={soundSrc(sound)} label={sound.label} />
                  <span className="truncate">{sound.label}</span>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/door/sounds"
            prefetch
            className={buttonVariants({
              variant: "outline",
              className: "self-start",
            })}
          >
            音效池
          </Link>
        </div>
      </FieldRow>
    </FieldList>
  )
}

// The lab's voice first, then every member's shared voice on tts.winlab.tw.
function VoiceSelect({
  voice,
  voices,
}: {
  voice: string
  voices: { lab: string; voices: { username: string; name: string }[] }
}) {
  const items = [
    ...voices.voices
      .filter((v) => v.username === voices.lab)
      .map((v) => ({ value: v.username, label: `${v.name}（預設）` })),
    ...voices.voices
      .filter((v) => v.username !== voices.lab)
      .map((v) => ({ value: v.username, label: v.name })),
  ]
  if (!items.some((item) => item.value === voice))
    items.unshift({
      value: voice,
      label: voice === voices.lab ? "預設" : voice,
    })
  return (
    <Select
      value={voice}
      onValueChange={(next) =>
        report(saveDoorVoice(String(next)), "已儲存，錄好前先用預設聲音").catch(
          () => {}
        )
      }
      items={items}
    >
      <SelectTrigger aria-label="念的聲音" className="w-48">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
