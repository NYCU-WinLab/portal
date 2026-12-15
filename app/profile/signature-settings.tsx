"use client"

import {
  SettingsGroup,
  SettingsRow,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings-list"
import { SignaturePad, SignaturePreview } from "@/components/signature-pad"
import { Button } from "@/components/ui/button"
import { report } from "@/lib/report"

import { saveSignature, saveSignatureSettings } from "./actions"

const corners = [
  { value: "br", label: "右下" },
  { value: "bl", label: "左下" },
  { value: "tr", label: "右上" },
  { value: "tl", label: "左上" },
]

// The member's handwritten signature and where it goes on what they upload.
export function SignatureSettings({
  image,
  stamp,
  corner,
}: {
  image: string | null
  stamp: boolean
  corner: string
}) {
  return (
    <div className="flex flex-col gap-4">
      {image && <SignaturePreview src={image} className="w-64" />}
      <SettingsGroup>
        <SettingsRow label="手寫簽名" note={image ? undefined : "還沒簽"}>
          <SignaturePad
            trigger={
              <Button variant="outline">{image ? "重新簽名" : "簽名"}</Button>
            }
            onSave={(dataUrl) => report(saveSignature(dataUrl), "已儲存簽名")}
          />
        </SettingsRow>
        <SettingsSwitch
          label="蓋在上傳的檔案"
          checked={stamp}
          disabled={!image}
          onCheckedChange={(checked) =>
            report(
              saveSignatureSettings({ stamp: checked }),
              checked ? "會蓋上簽名" : "不蓋簽名"
            ).catch(() => {})
          }
        />
        <SettingsSelect
          label="位置"
          value={corner}
          items={corners}
          onValueChange={(value) =>
            report(saveSignatureSettings({ corner: value }), "已儲存").catch(
              () => {}
            )
          }
        />
      </SettingsGroup>
    </div>
  )
}
