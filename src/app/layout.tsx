import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { SiteHeader } from "./components/SiteHeader";
import { openSession } from "./server/session";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Sauce Control", template: "%s · Sauce Control" },
  description: "Source control for your family recipes. Versions, variants and who added what.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#fbf6ec" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { member } = await openSession();
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to the recipe
        </a>
        <SiteHeader member={member} />
        <main id="main" className="page">
          {children}
        </main>
      </body>
    </html>
  );
}
