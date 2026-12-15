/** Where a member's avatar is, from the version a list gave with them;
 * null without a picture, so no request is made and the initial shows. */
export function avatarSrc(id: string, version: string | null | undefined) {
  return version ? `/avatars/${id}?v=${version}` : null
}
