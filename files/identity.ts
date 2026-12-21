/**
 * The storage trusts the uid it is called with, so a service running as root
 * could reach every file there. Throws for uid 0.
 */
export function refuseRoot(uid: number | undefined) {
  if (uid === 0)
    throw new Error(
      "the file service must not run as root: set FILES_USER to the storage's user"
    )
}
