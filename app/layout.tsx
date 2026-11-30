import type { Metadata, Viewport } from "next";
import "./tokens.css";
import "./globals.css";

export const metadata: Metadata = {
  // absolute URLs for the share image (app/opengraph-image.png)
  metadataBase: new URL("https://ring-the-city.vercel.app"),
  title: "도시의 소리",
  description: "폰을 거리에 비추면, 지나가는 것들이 가장자리에 닿을 때마다 소리가 나요.",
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
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
