import { categories } from "@/lib/wiki/pages"

// A wiki category's name with its emoji before it, sized like the ones that
// mark the services on the home page. Screen readers get the name alone.
export function CategoryName({ category }: { category: string }) {
  const found = categories.find((c) => c.key === category)
  if (!found) return category
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="w-6 shrink-0 text-center">
        {found.emoji}
      </span>
      {found.label}
    </span>
  )
}
