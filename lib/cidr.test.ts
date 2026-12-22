import { expect, test } from "bun:test"

import { cidr } from "@/lib/cidr"

test("addresses and networks become CIDR", () => {
  expect(cidr("203.0.113.7")).toBe("203.0.113.7/32")
  expect(cidr(" 10.0.0.0/8 ")).toBe("10.0.0.0/8")
  expect(cidr("2001:DB8::1")).toBe("2001:db8::1/128")
  expect(cidr("2001:db8::/32")).toBe("2001:db8::/32")
  expect(cidr("0.0.0.0/0")).toBe("0.0.0.0/0")
})

test("what sshd would refuse, or read otherwise, is no network", () => {
  for (const text of [
    "",
    "host.example.com",
    "10.0.0.5/8",
    "10.0.0.0/33",
    "10.0.0.0/08",
    "10.0.0.0/8/8",
    "10.0.0",
    "!10.0.0.0/8",
    "*",
    "10.0.0.1,10.0.0.2",
    "2001:db8::1/32",
    "2001:db8::/129",
    "fe80::1%eth0",
    "::ffff:10.0.0.1",
  ])
    expect(cidr(text)).toBeNull()
})
