"use client"

import { cn } from "@/lib/utils"

// A meme of the gallery's meme area (issue 704) as it shows in chat and on
// its page: a picture, or a clip that plays muted on a loop like a GIF, with
// no controls. width and height keep its shape before it loads.
export function MemeMedia({
  id,
  media,
  width,
  height,
  title,
  className,
}: {
  id: string
  media: "image" | "video"
  width: number
  height: number
  title: string
  className?: string
}) {
  const src = `/gallery/memes/media/${id}/full`
  const box = cn("block h-auto max-w-full bg-muted", className)
  if (media === "video")
    return (
      <video
        src={src}
        poster={`/gallery/memes/media/${id}/thumb`}
        aria-label={title}
        autoPlay
        loop
        muted
        playsInline
        disablePictureInPicture
        preload="auto"
        className={box}
        width={width}
        height={height}
      />
    )
  return (
    // eslint-disable-next-line @next/next/no-img-element -- served by /gallery/memes/media behind the session
    <img src={src} alt={title} width={width} height={height} className={box} />
  )
}
