import type { Metadata, Viewport } from "next"
import {
  Inter,
  JetBrains_Mono,
  Noto_Sans_JP,
  Noto_Sans_TC,
} from "next/font/google"

import "./globals.css"
import { ChatBubble } from "@/components/chat-bubble"
import { NewVersion } from "@/components/new-version"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { reloadDead } from "@/lib/reload-dead"
import { runningVersion } from "@/lib/running-version"
import { startupImages } from "@/lib/splash"
import { firstPaint, followTheme, themeColor } from "@/lib/theme-color"
import { cn } from "@/lib/utils"

// The font variables the WinLab base expects; the stack order lives in
// globals.css.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" })
const notoSansJp = Noto_Sans_JP({
  subsets: ["latin"],
  variable: "--font-noto-sans-jp",
})
const notoSansTc = Noto_Sans_TC({
  subsets: ["latin"],
  variable: "--font-noto-sans-tc",
})
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
})

export const metadata: Metadata = {
  title: "WinLab Portal",
  description: "WinLab 的內部服務。",
  // Added to a home screen, the portal opens as its own app.
  appleWebApp: {
    capable: true,
    title: "WinLab",
    statusBarStyle: "default",
    startupImage: startupImages,
  },
  // Next.js writes only mobile-web-app-capable, and iOS downloads the
  // launch screens above only when it also sees the Apple name (issue 518,
  // Next.js issue 74524).
  other: { "apple-mobile-web-app-capable": "yes" },
}

export const viewport: Viewport = {
  themeColor,
  colorScheme: "light dark",
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  const version = runningVersion()
  return (
    <html
      lang="zh-TW"
      suppressHydrationWarning
      className={cn(
        "antialiased",
        inter.variable,
        notoSansJp.variable,
        notoSansTc.variable,
        jetbrainsMono.variable
      )}
    >
      <head>
        <style dangerouslySetInnerHTML={{ __html: firstPaint }} />
        <script dangerouslySetInnerHTML={{ __html: followTheme }} />
        <script dangerouslySetInnerHTML={{ __html: reloadDead }} />
      </head>
      <body>
        <ThemeProvider>
          {children}
          <ChatBubble />
          {version && <NewVersion version={version} />}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  )
}
