"use client"

import { ListMusicIcon } from "lucide-react"
import Link from "next/link"
import * as React from "react"

import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from "@/components/settings-list"
import { buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import { PlayButton, soundSrc } from "../door/sounds/play-button"
import { saveDoorSpeakName, saveDoorSuffix } from "./actions"

// What the door says when the member comes in: the panel's suffix after
// their name, whether the door says "Hi <name>" first, and the playlist it
// picks a sound from (kept on /door/sounds).
export function DoorGreetingSettings({
  suffix,
  speakName,
  playlist,
}: {
  suffix: string | null
  speakName: boolean
  playlist: { id: string; version: string; label: string }[]
}) {
  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup>
        <SettingsRow label="名字後面">
          <SuffixInput saved={suffix ?? ""} />
        </SettingsRow>
        <SettingsSwitch
          label="念我的名字"
          checked={speakName}
          onCheckedChange={(checked) =>
            report(
              saveDoorSpeakName(checked),
              checked ? "開門會先念 Hi 你的名字" : "開門只播音效"
            ).catch(() => {})
          }
        />
      </SettingsGroup>
      <SettingsGroup
        title="開門音效"
        action={
          <Link
            href="/door/sounds"
            prefetch
            aria-label="音效池"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ListMusicIcon />
          </Link>
        }
      >
        {playlist.length === 0 ? (
          <SettingsRow label="實驗室預設" />
        ) : (
          playlist.map((sound) => (
            <SettingsRow key={sound.id} label={sound.label}>
              <PlayButton src={soundSrc(sound)} label={sound.label} />
            </SettingsRow>
          ))
        )}
      </SettingsGroup>
    </div>
  )
}

// One field saves itself when the member leaves it or presses Enter; there
// is no button beside it.
function SuffixInput({ saved }: { saved: string }) {
  const [text, setText] = React.useState(saved)
  const last = React.useRef(saved)
  function save() {
    const value = text.trim()
    if (value === last.current) return
    report(saveDoorSuffix(value), "已儲存")
      .then(() => (last.current = value))
      .catch(() => setText(last.current))
  }
  return (
    <span className="w-32 md:w-40">
      <Input
        value={text}
        placeholder="！！"
        aria-label="名字後面"
        maxLength={64}
        onChange={(event) => setText(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          // Enter that picks an IME candidate is not a save.
          const composing =
            event.nativeEvent.isComposing || event.keyCode === 229
          if (event.key === "Enter" && !composing) event.currentTarget.blur()
        }}
      />
    </span>
  )
}
