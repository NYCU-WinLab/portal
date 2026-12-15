"use client"

import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { CodeBlock } from "@/components/ui/code-block"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import { newAgent } from "../chat/actions"
import { registerSentence } from "./sentence"

const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim()

// An agent registers itself from one sentence, key and all. Making the
// account by hand is the second way, for an agent without the portal's MCP.
export function NewAgent() {
  const [open, setOpen] = React.useState<"paste" | "form" | null>(null)
  return (
    <>
      <Button onClick={() => setOpen("paste")}>新增 agent</Button>
      <Dialog
        open={open === "paste"}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>新增 agent</DialogTitle>
          </DialogHeader>
          <CodeBlock title="貼給你的 agent" code={registerSentence} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen("form")}>
              自己填
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <FormDialog
        open={open === "form"}
        onOpenChange={(next) => !next && setOpen(null)}
        title="新增 agent"
        submitLabel="新增"
        onSubmit={(data) =>
          report(
            newAgent(
              text(data, "handle").replace(/^@/, ""),
              text(data, "name")
            ),
            "已新增"
          )
        }
      >
        <FormField label="名稱" required>
          <Input name="name" maxLength={60} autoComplete="off" />
        </FormField>
        <FormField label="Handle（小寫英文）" required>
          <Input
            name="handle"
            maxLength={33}
            placeholder="kilo"
            autoComplete="off"
            autoCapitalize="none"
          />
        </FormField>
      </FormDialog>
    </>
  )
}
