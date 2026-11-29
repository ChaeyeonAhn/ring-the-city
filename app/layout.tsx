import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import "./tokens.css";
import "./grain.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ring the City",
  description: "Point your phone at the street. Things passing by ring when they touch an edge.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0a0a0a",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistMono.variable}>
      <head>
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
