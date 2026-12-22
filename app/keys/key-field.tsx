import { cn } from "@/lib/utils"

/** One named value of a key: the name muted, the value beside it. */
export function KeyField({
  label,
  wrap,
  children,
}: {
  label: string
  /** For a value the member must read whole. */
  wrap?: boolean
  children: React.ReactNode
}) {
  return (
    <div className="flex gap-6">
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0", wrap ? "wrap-anywhere" : "truncate")}>
        {children}
      </dd>
    </div>
  )
}
