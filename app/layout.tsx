import type { ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Geist, JetBrains_Mono } from "next/font/google";
import SmoothDetails from "@/components/SmoothDetails";
import Analytics from "@/components/Analytics";
import { analyticsConfig } from "@/lib/analytics/config";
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

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render at request time, so POSTHOG_KEY is read from the server's environment then (a Railway variable that the
  // Docker build does not see) and never frozen into a page built ahead. Every page is already dynamic; this makes sure.
  await connection();
  const analytics = analyticsConfig();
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
        <Analytics postHogKey={analytics?.key ?? null} uiHost={analytics?.ui ?? null} />
      </body>
    </html>
  );
}
