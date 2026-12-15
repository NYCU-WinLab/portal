// iOS ignores the manifest's colors and icon on launch: without a startup
// image that matches the phone's screen exactly, it holds an empty screen
// (black in dark mode) until the page first paints. One entry per iPhone
// screen: width and height in points, then the pixel ratio.
const screens = [
  [375, 667, 2],
  [375, 812, 3],
  [390, 844, 3],
  [393, 852, 3],
  [402, 874, 3],
  [414, 896, 2],
  [414, 896, 3],
  [420, 912, 3],
  [428, 926, 3],
  [430, 932, 3],
  [440, 956, 3],
] as const

export type Scheme = "light" | "dark"

export const splashes = screens.flatMap(([width, height, ratio]) =>
  (["light", "dark"] as Scheme[]).map((scheme) => ({
    name: `${width * ratio}x${height * ratio}-${scheme}.png`,
    width: width * ratio,
    height: height * ratio,
    ratio,
    scheme,
    media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait) and (prefers-color-scheme: ${scheme})`,
  }))
)

export const startupImages = splashes.map(({ name, media }) => ({
  url: `/splash/${name}`,
  media,
}))
