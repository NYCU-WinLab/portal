// A small streaming zip writer for exports. Entries are stored without
// compression and bytes pass straight through: nothing holds a whole file, so
// memory stays at one chunk plus the central directory (about 100 B an entry).
//
// A file's size and checksum are only known after its last byte, so every
// entry uses a data descriptor, and every local header carries a zip64 extra
// field with a 64-bit descriptor: a file of any size is valid. The central
// directory, the last thing written, uses zip64 fields only for values that
// do not fit in 32 bits, so a small archive opens in any tool.
import { crc32 } from "node:zlib"

export type ZipEntry = {
  /** Name inside the archive; `/` makes folders. UTF-8. */
  name: string
  data: Iterable<Uint8Array> | AsyncIterable<Uint8Array>
  /** Defaults to now. Zip stores local time with 2 s steps, from 1980. */
  modified?: Date
}

const U32 = 0xffffffff
const U16 = 0xffff
const UTF8_AND_DESCRIPTOR = 0x0808

type Done = {
  name: Uint8Array
  crc: number
  size: number
  offset: number
  time: number
  date: number
}

function dos(date: Date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107)
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

function view(size: number) {
  const bytes = new Uint8Array(size)
  return { bytes, dv: new DataView(bytes.buffer) }
}

function localHeader(name: Uint8Array, time: number, date: number) {
  const { bytes, dv } = view(30 + name.length + 20)
  dv.setUint32(0, 0x04034b50, true)
  dv.setUint16(4, 45, true)
  dv.setUint16(6, UTF8_AND_DESCRIPTOR, true)
  dv.setUint16(10, time, true)
  dv.setUint16(12, date, true)
  dv.setUint32(18, U32, true)
  dv.setUint32(22, U32, true)
  dv.setUint16(26, name.length, true)
  dv.setUint16(28, 20, true)
  bytes.set(name, 30)
  dv.setUint16(30 + name.length, 1, true)
  dv.setUint16(32 + name.length, 16, true) // sizes stay 0 here: see descriptor
  return bytes
}

function descriptor(crc: number, size: number) {
  const { bytes, dv } = view(24)
  dv.setUint32(0, 0x08074b50, true)
  dv.setUint32(4, crc, true)
  dv.setBigUint64(8, BigInt(size), true)
  dv.setBigUint64(16, BigInt(size), true)
  return bytes
}

function centralEntry(e: Done) {
  const big: bigint[] = []
  if (e.size >= U32) big.push(BigInt(e.size), BigInt(e.size))
  if (e.offset >= U32) big.push(BigInt(e.offset))
  const extra = big.length ? 4 + big.length * 8 : 0
  const { bytes, dv } = view(46 + e.name.length + extra)
  dv.setUint32(0, 0x02014b50, true)
  dv.setUint16(4, (3 << 8) | 45, true) // made on unix
  dv.setUint16(6, big.length ? 45 : 20, true)
  dv.setUint16(8, UTF8_AND_DESCRIPTOR, true)
  dv.setUint16(12, e.time, true)
  dv.setUint16(14, e.date, true)
  dv.setUint32(16, e.crc, true)
  dv.setUint32(20, Math.min(e.size, U32), true)
  dv.setUint32(24, Math.min(e.size, U32), true)
  dv.setUint16(28, e.name.length, true)
  dv.setUint16(30, extra, true)
  dv.setUint32(38, (0o100644 << 16) >>> 0, true)
  dv.setUint32(42, Math.min(e.offset, U32), true)
  bytes.set(e.name, 46)
  if (extra) {
    const at = 46 + e.name.length
    dv.setUint16(at, 1, true)
    dv.setUint16(at + 2, big.length * 8, true)
    big.forEach((n, i) => dv.setBigUint64(at + 4 + i * 8, n, true))
  }
  return bytes
}

function end(count: number, size: number, offset: number) {
  const needs64 = count >= U16 || size >= U32 || offset >= U32
  const zip64 = view(needs64 ? 56 + 20 : 0)
  if (needs64) {
    const { dv } = zip64
    dv.setUint32(0, 0x06064b50, true)
    dv.setBigUint64(4, BigInt(44), true)
    dv.setUint16(12, (3 << 8) | 45, true)
    dv.setUint16(14, 45, true)
    dv.setBigUint64(24, BigInt(count), true)
    dv.setBigUint64(32, BigInt(count), true)
    dv.setBigUint64(40, BigInt(size), true)
    dv.setBigUint64(48, BigInt(offset), true)
    dv.setUint32(56, 0x07064b50, true)
    dv.setBigUint64(64, BigInt(offset + size), true)
    dv.setUint32(72, 1, true)
  }
  const { bytes, dv } = view(22)
  dv.setUint32(0, 0x06054b50, true)
  dv.setUint16(8, Math.min(count, U16), true)
  dv.setUint16(10, Math.min(count, U16), true)
  dv.setUint32(12, Math.min(size, U32), true)
  dv.setUint32(16, Math.min(offset, U32), true)
  return [zip64.bytes, bytes]
}

/** The archive as chunks, produced as the entries are read. */
export async function* zip(
  entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>
): AsyncGenerator<Uint8Array> {
  const done: Done[] = []
  const encoder = new TextEncoder()
  let offset = 0

  for await (const entry of entries) {
    if (!entry.name.isWellFormed()) throw new Error("zip: name is not UTF-8")
    const name = encoder.encode(entry.name)
    if (name.length > U16) throw new Error("zip: name too long")
    const { time, date } = dos(entry.modified ?? new Date())
    const start = offset

    const head = localHeader(name, time, date)
    offset += head.length
    yield head

    let crc = 0
    let size = 0
    for await (const chunk of entry.data) {
      crc = crc32(chunk, crc)
      size += chunk.length
      offset += chunk.length
      yield chunk
    }

    const tail = descriptor(crc, size)
    offset += tail.length
    yield tail
    done.push({ name, crc, size, offset: start, time, date })
  }

  const directory = offset
  for (const e of done) {
    const chunk = centralEntry(e)
    offset += chunk.length
    yield chunk
  }
  for (const chunk of end(done.length, offset - directory, directory))
    if (chunk.length) yield chunk
}

/** The same archive as a web stream, for a `Response` body. */
export function zipStream(entries: Parameters<typeof zip>[0]) {
  const chunks = zip(entries)
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() {
      await chunks.return(undefined)
    },
  })
}
