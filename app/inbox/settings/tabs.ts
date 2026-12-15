// Apart from the client component, so the page can read them on the server.
export const tabs = ["notify", "agent", "more"] as const
export type Tab = (typeof tabs)[number]
