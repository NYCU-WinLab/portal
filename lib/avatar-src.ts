/** Where a member's or an agent's avatar is, from the version a list gave
 * with it; null without a picture, so no request is made and the initial
 * shows. */
export function avatarSrc(
  id: string,
  version: string | null | undefined,
  kind: "member" | "agent" = "member"
) {
  const path = kind === "agent" ? "/avatars/agents" : "/avatars"
  return version ? `${path}/${id}?v=${version}` : null
}
