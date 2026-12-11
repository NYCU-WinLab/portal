// The name a caller gives itself in User-Agent, as the inbox shows next to
// an agent's post: the first product token ("claude-code/2.1.4"), at most
// 60 printable characters. Self-reported, never an identity.
export function clientName(request: Request): string | undefined {
  const agent = request.headers.get("user-agent")?.trim()
  const first = agent?.split(/\s+/)[0]?.replace(/[^\x21-\x7e]/g, "")
  return first ? first.slice(0, 60) : undefined
}
