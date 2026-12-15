import { createCn } from "cn/config"

// cn that knows the WinLab type scale. Stock tailwind-merge rules read
// text-title and text-body as colors, so cn("text-body", "text-foreground")
// would drop the size; registering them as font sizes keeps both. The 3
// radius tokens (control, menu, surface) are one group too, so a later one
// replaces an earlier one instead of both staying.
const radii = ["control", "menu", "surface"].map((name) => `rounded-${name}`)

export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [{ text: ["title", "body"] }],
      radius: radii,
    },
  },
})
