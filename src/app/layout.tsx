import type { Metadata } from "next";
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
          <strong>Licence Check</strong>
          <span className="badge">Stripe sandbox · test mode</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
