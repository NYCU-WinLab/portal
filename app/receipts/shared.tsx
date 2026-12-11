"use client"

import {
  CreditCardIcon,
  DownloadIcon,
  EllipsisIcon,
  EyeIcon,
  FilesIcon,
  ReceiptIcon,
} from "lucide-react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import dynamic from "next/dynamic"
import * as React from "react"

import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Toggle } from "@/components/ui/toggle"
import {
  type ExpenseStatus,
  expenseStatuses,
  type ReceiptKind,
  type Service,
  type ServiceGroup,
  serviceGroups,
  services,
} from "@/lib/receipts"

/** A select over a fixed set of labelled options. */
export function Choice({
  value,
  options,
  onChange,
  label,
  name,
  className = "w-28",
}: {
  value?: string | null
  options: Record<string, string>
  onChange?: (value: string) => void
  label: string
  name?: string
  className?: string
}) {
  return (
    <Select
      name={name}
      value={onChange ? value || null : undefined}
      defaultValue={onChange ? undefined : value || undefined}
      items={options}
      onValueChange={(next) => next && onChange?.(String(next))}
    >
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue placeholder={`選擇${label}`} />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([key, text]) => (
          <SelectItem key={key} value={key}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function RowMenu({ children }: { children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="更多" />}
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

const icons: Record<ReceiptKind, typeof ReceiptIcon> = {
  receipt: ReceiptIcon,
  card_statement: CreditCardIcon,
  merged_invoice: FilesIcon,
}

const PdfView = dynamic(
  () => import("@/components/pdf-view").then((m) => m.PdfView),
  { ssr: false }
)

function PdfPages({ file }: { file: string }) {
  const [page, setPage] = React.useState(1)
  return <PdfView file={file} page={page} onPageChange={setPage} />
}

/** One stored PDF, previewed in place or downloaded. */
export function FileItem({
  file,
  detail,
  actions,
}: {
  file: { id: string; name: string; kind: ReceiptKind }
  detail: string
  actions?: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
  const Icon = icons[file.kind]
  const url = `/receipts/files/${file.id}`
  return (
    <>
      <Attachment>
        <AttachmentMedia>
          <Icon />
        </AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle>{file.name}</AttachmentTitle>
          <AttachmentDescription>{detail}</AttachmentDescription>
        </AttachmentContent>
        <AttachmentActions>
          <AttachmentAction aria-label="預覽" onClick={() => setOpen(true)}>
            <EyeIcon />
          </AttachmentAction>
          <AttachmentAction
            aria-label="下載"
            nativeButton={false}
            render={<a href={`${url}?download`} />}
          >
            <DownloadIcon />
          </AttachmentAction>
          {actions}
        </AttachmentActions>
        <AttachmentTrigger
          aria-label={`預覽 ${file.name}`}
          onClick={() => setOpen(true)}
        />
      </Attachment>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle className="truncate">{file.name}</DialogTitle>
          </DialogHeader>
          <PdfPages file={url} />
        </DialogContent>
      </Dialog>
    </>
  )
}

// The value the project select uses for "every project".
const ALL = "__all__"
const statusFilters = [
  { key: "all", label: "全部" },
  ...Object.entries(expenseStatuses).map(([key, label]) => ({ key, label })),
]

/** A service filter: a group (ai, cloud) or one service. */
export type ServiceFilter = ServiceGroup | Service

const serviceKeys = Object.keys(services) as Service[]
const serviceFilterLabels: Record<string, string> = {
  [ALL]: "所有服務",
  ai: "全部 AI",
  cloud: "全部雲端",
  ...Object.fromEntries(serviceKeys.map((key) => [key, services[key].label])),
}

/** Whether an expense's service passes a service filter. */
export function matchesService(
  service: Service | null,
  filter: ServiceFilter | null
) {
  if (!filter) return true
  if (!service) return false
  return filter in serviceGroups
    ? services[service].group === filter
    : service === filter
}

// Status, project and service filters, kept in the URL
// (?status=draft&project=<name>&service=ai) so a refresh keeps them. Full
// width on a narrow screen.
export function useFilters(projects: string[]) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const status = (params.get("status") ?? "all") as "all" | ExpenseStatus
  const project = params.get("project")
  const rawService = params.get("service")
  const service =
    rawService && rawService in serviceFilterLabels && rawService !== ALL
      ? (rawService as ServiceFilter)
      : null
  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    const query = next.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }
  const bar = (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div
        role="group"
        aria-label="狀態"
        className="flex gap-2 *:flex-1 sm:*:flex-none"
      >
        {statusFilters.map((option) => (
          <Toggle
            key={option.key}
            size="text"
            pressed={status === option.key}
            onPressedChange={() =>
              set("status", option.key === "all" ? null : option.key)
            }
          >
            {option.label}
          </Toggle>
        ))}
      </div>
      {projects.length > 0 && (
        <Select
          value={project ?? ALL}
          onValueChange={(value) =>
            set("project", value === ALL ? null : String(value))
          }
          items={[
            { value: ALL, label: "所有計畫" },
            ...projects.map((name) => ({ value: name, label: name })),
          ]}
        >
          <SelectTrigger aria-label="計畫" className="w-full sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>所有計畫</SelectItem>
            {projects.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Select
        value={service ?? ALL}
        onValueChange={(value) =>
          set("service", value === ALL ? null : String(value))
        }
        items={serviceFilterLabels}
      >
        <SelectTrigger aria-label="服務" className="w-full sm:w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>所有服務</SelectItem>
          {(Object.keys(serviceGroups) as ServiceGroup[]).map((group) => (
            <SelectGroup key={group}>
              <SelectLabel>{serviceGroups[group]}</SelectLabel>
              <SelectItem value={group}>
                {serviceFilterLabels[group]}
              </SelectItem>
              {serviceKeys
                .filter((key) => services[key].group === group)
                .map((key) => (
                  <SelectItem key={key} value={key}>
                    {services[key].label}
                  </SelectItem>
                ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
  return { status, project, service, bar }
}

const MAX_SIDE = 2000

/** A photo shrunk to at most 2000 px on its long side, as JPEG. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const ratio = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * ratio)
  canvas.height = Math.round(bitmap.height * ratio)
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("圖片轉檔失敗"))),
      "image/jpeg",
      0.85
    )
  )
}

async function base64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** A picked file as upload_receipt takes it: PDF as is, a photo as JPEG. */
export async function encode(file: File) {
  const pdf = file.type === "application/pdf"
  return {
    contentType: pdf ? "application/pdf" : "image/jpeg",
    base64: await base64(pdf ? file : await shrink(file)),
  }
}

export const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp"
export const LIMIT = 10 * 1024 * 1024
