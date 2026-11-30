import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./tokens.css";
import "./grain.css";
import "./globals.css";

// D2Coding (Naver, OFL), Korean subset: one coding font for everything
const d2 = localFont({
  src: [
    { path: "../node_modules/d2coding/fonts/d2coding-subset.woff2", weight: "400" },
    { path: "../node_modules/d2coding/fonts/d2coding-bold-subset.woff2", weight: "700" },
  ],
  variable: "--font-d2",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ring the city",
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
    <html lang="en" className={d2.variable}>
      <body>{children}</body>
    </html>
  );
}
