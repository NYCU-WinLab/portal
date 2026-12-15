import { CallProvider } from "./call-panel"

// Keeps a call connected while the member moves between chat pages.
export default function ChatLayout({ children }: LayoutProps<"/chat">) {
  return <CallProvider>{children}</CallProvider>
}
