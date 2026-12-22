import { isIP } from "node:net"

/** An address or network as sshd's source-address takes it, or null. sshd
 * refuses the whole certificate when a network has host bits set
 * (10.0.0.5/8), so that is no network here either. */
export function cidr(text: string): string | null {
  const [address, length, ...more] = text.trim().toLowerCase().split("/")
  const family = isIP(address)
  if (!family || more.length || address.includes("%")) return null
  // ::ffff:10.0.0.1 is an IPv4 address in disguise; sshd compares it as v4.
  if (family === 6 && address.includes(".")) return null
  const bits = family === 4 ? 32 : 128
  if (length !== undefined && !/^(0|[1-9]\d{0,2})$/.test(length)) return null
  const prefix = length === undefined ? bits : Number(length)
  if (prefix > bits) return null
  if (prefix < bits && !startsNetwork(address, family === 4, prefix))
    return null
  return `${address}/${prefix}`
}

/** Whether every bit of the address after the prefix is zero. */
function startsNetwork(address: string, v4: boolean, prefix: number) {
  const bits = v4
    ? address.split(".").map((part) => binary(Number(part), 8))
    : groups(address).map((part) => binary(parseInt(part, 16), 16))
  return !bits.join("").slice(prefix).includes("1")
}

const binary = (value: number, width: number) =>
  value.toString(2).padStart(width, "0")

/** The 8 groups of an IPv6 address, :: written out. */
function groups(address: string) {
  const [head, tail] = address.split("::")
  const split = (part?: string) => (part ? part.split(":") : [])
  const first = split(head)
  const last = split(tail)
  const zeros = Array<string>(8 - first.length - last.length).fill("0")
  return [...first, ...zeros, ...last]
}
