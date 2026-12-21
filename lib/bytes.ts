/** 12 B, 240 KB, 3.2 MB, 1.5 GB. Limits and usage go by 1024 (the cloud's
 * 1.5 TB is 1.5 TiB); step 1000 is how disks are sold, for one file's size. */
export function bytes(size: number, step = 1024) {
  if (size < step) return `${size} B`
  const units = ["KB", "MB", "GB", "TB"]
  let value = size / step
  let unit = 0
  while (value >= step && unit < units.length - 1) {
    value /= step
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`
}
