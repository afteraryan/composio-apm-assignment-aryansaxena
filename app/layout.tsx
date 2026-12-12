import type { ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Geist, JetBrains_Mono } from "next/font/google";
import SmoothDetails from "@/components/SmoothDetails";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], weight: ["300", "400", "500"], variable: "--font-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono" });

const description = "How hard it is to register an OAuth app with a provider, how long it takes, and what to do next.";

// metadataBase makes the link preview images (app/opengraph-image.tsx, app/twitter-image.tsx) full addresses.
export const metadata: Metadata = {
  metadataBase: new URL("https://composiooauth.afteraryan.com"),
  title: "OAuth setup guides",
  description,
  openGraph: { title: "OAuth setup guides", description, siteName: "OAuth setup guides", type: "website" },
  twitter: { card: "summary_large_image", title: "OAuth setup guides", description },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <header className="site-header">
          <div className="wrap header-row">
            <Link href="/" className="brand">
              OAuth setup guides
            </Link>
            <nav aria-label="Main">
              <Link href="/">Home</Link>
              <Link href="/evidence">Evidence</Link>
            </nav>
          </div>
        </header>
        <main className="wrap">{children}</main>
        <SmoothDetails />
      </body>
    </html>
  );
}
