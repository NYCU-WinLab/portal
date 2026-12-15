// The closed state of every pick-a-value control (select, combobox): it has
// to read as the same kind of field as Input, so they share one class list.
// Like Input it fills its column, so a stacked form on a phone lines up; a
// compact one beside other content sets its width from md up (md:w-40).
export const fieldTriggerClassName =
  "flex h-10 w-full items-center justify-between gap-2 rounded-control border border-input bg-transparent px-3 text-body whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground dark:bg-input/30 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
