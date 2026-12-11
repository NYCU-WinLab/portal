"use client"

import * as React from "react"

import { FieldList, FieldRow } from "@/components/field-list"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import { pingEvents, removeWebhook, saveWebhook } from "../actions"

// Where the portal posts this member's inbox events. The secret is shown
// once, after saving; saving again re-enables a webhook that disabled
// itself after failures.
export function WebhookForm({
  url,
  saved,
  status,
  disabled,
}: {
  url: string
  saved: boolean
  status: string | null
  disabled: boolean
}) {
  const [text, setText] = React.useState(url)
  const [secret, setSecret] = React.useState<string | null>(null)

  const save = (rotate = false) =>
    saveWebhook(text.trim(), rotate).then(async (outcome) => {
      await report(Promise.resolve(outcome), "已儲存")
      if (outcome.result) setSecret(outcome.result.secret)
    })

  return (
    <FieldList>
      <FieldRow label="Webhook">
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault()
            if (text.trim()) save().catch(() => {})
          }}
        >
          <Input
            type="url"
            value={text}
            placeholder="https://"
            aria-label="Webhook 網址"
            maxLength={500}
            className="sm:w-96"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              const composing =
                event.nativeEvent.isComposing || event.keyCode === 229
              if (event.key === "Enter" && composing) event.preventDefault()
            }}
          />
          <Button type="submit">{disabled ? "重新啟用" : "儲存"}</Button>
        </form>
      </FieldRow>
      {secret && (
        <FieldRow label="簽章密鑰">
          <code className="break-all">{secret}</code>
        </FieldRow>
      )}
      {saved && (
        <>
          <FieldRow label="狀態">{status}</FieldRow>
          <FieldRow label="其他">
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  report(pingEvents(), "已送出測試事件").catch(() => {})
                }
              >
                送測試事件
              </Button>
              <Button
                variant="outline"
                onClick={() => save(true).catch(() => {})}
              >
                換密鑰
              </Button>
              <Button
                variant="ghost"
                onClick={() =>
                  report(removeWebhook(), "已移除")
                    .then(() => {
                      setText("")
                      setSecret(null)
                    })
                    .catch(() => {})
                }
              >
                移除
              </Button>
            </div>
          </FieldRow>
        </>
      )}
    </FieldList>
  )
}
