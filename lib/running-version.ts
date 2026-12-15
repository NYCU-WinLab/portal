/** The build this server runs: sha-<commit>, set by the deploy in .env. None
 * in development, where pages never ask. */
export const runningVersion = () => process.env.PORTAL_VERSION || null
