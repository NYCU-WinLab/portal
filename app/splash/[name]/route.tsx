import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { ImageResponse } from "next/og"

import { splashes } from "@/lib/splash"
import { background } from "@/lib/theme-color"

// The launch screens of the installed app on iPhone, drawn at build time:
// the lab's mark in the middle of the page's own background.
export const dynamic = "force-static"
export const dynamicParams = false

export const generateStaticParams = () => splashes.map(({ name }) => ({ name }))

export async function GET(
  _request: Request,
  { params }: RouteContext<"/splash/[name]">
) {
  const { name } = await params
  const splash = splashes.find((item) => item.name === name)
  if (!splash) return new Response(null, { status: 404 })
  const { width, height, ratio, scheme } = splash
  const mark = await readFile(join(process.cwd(), "public/door/icon-512.png"))
  return new ImageResponse(
    <div
      tw={`flex h-full w-full items-center justify-center bg-[${background[scheme]}]`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- drawn to a PNG */}
      <img
        alt=""
        src={`data:image/png;base64,${mark.toString("base64")}`}
        width={96 * ratio}
        height={96 * ratio}
      />
    </div>,
    { width, height }
  )
}
