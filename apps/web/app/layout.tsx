import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "audit-control-plane", description: "Tier 2 verifier and approval ledger" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="mx-auto max-w-6xl px-4 py-6 font-sans">
        <header className="mb-6 flex items-baseline justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
          <a href="/" className="text-lg font-semibold">audit-control-plane</a>
          <span className="text-sm text-zinc-500">Tier 2 · verifier and approval ledger</span>
        </header>
        {children}
      </body>
    </html>
  );
}
