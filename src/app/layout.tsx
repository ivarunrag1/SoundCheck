import type { Metadata } from "next";
import { DM_Sans, Righteous } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const righteous = Righteous({ weight: "400", subsets: ["latin"], variable: "--font-righteous" });
const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans" });

export const metadata: Metadata = {
  title: "Licence Check",
  description: "Check that your music licence covers the campaign before you publish.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${righteous.variable} ${dmSans.variable}`}>
      <body>
        <header className="site-header">
          <Link href="/" className="brand" aria-label="Licence Check home">
            <span className="eq" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
            </span>
            <span className="brand-name">Licence Check</span>
          </Link>
          <nav>
            <Link href="/">Campaigns</Link>
            <Link href="/catalogue">Catalogue</Link>
          </nav>
          <span className="badge">Stripe sandbox · test mode</span>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          Music by Indian composers, licensed for agencies worldwide. Demo: Stripe sandbox, fictional composers, generated test tones.
        </footer>
      </body>
    </html>
  );
}
