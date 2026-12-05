import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Licence Check",
  description: "Check that your music licence covers the campaign before you publish.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">
            Licence Check
          </Link>
          <nav>
            <Link href="/">Campaigns</Link>
            <Link href="/catalogue">Catalogue</Link>
          </nav>
          <span className="badge">Stripe sandbox · test mode</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
