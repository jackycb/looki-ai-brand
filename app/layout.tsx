import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Looki Intelligence Wall',
  description: 'Real-time news, reviews, voices and AI insights for Looki & Looki L1',
}

export const viewport: Viewport = {
  themeColor: '#0f1012',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}
