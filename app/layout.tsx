import type { Metadata, Viewport } from "next";
import "./tokens.css";
import "./grain.css";
import "./globals.css";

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
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
