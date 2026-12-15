// A wiki category's name with its emoji before it, sized like the ones that
// mark the services on the home page. Screen readers get the name alone.
export function CategoryName({
  category,
}: {
  category: { title: string; emoji: string }
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="w-6 shrink-0 text-center">
        {category.emoji}
      </span>
      {category.title}
    </span>
  )
}
