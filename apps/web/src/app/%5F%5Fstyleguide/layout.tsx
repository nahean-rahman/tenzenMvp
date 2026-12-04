import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo, ToastProvider } from "@tenzen/ui";
import { assertStyleguideEnabled } from "./guard";

// Evaluated per request so the APP_ENV check never runs at build time.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Design system | Tenzen.shop",
  robots: { index: false, follow: false },
};

const links = [
  { href: "/__styleguide", label: "Tokens" },
  { href: "/__styleguide/components", label: "Components" },
  { href: "/__styleguide/tables", label: "Tables" },
  { href: "/__styleguide/skeletons", label: "Loading" },
  { href: "/__styleguide/records", label: "Records & Editors" },
  { href: "/__styleguide/discovery", label: "Discovery" },
  { href: "/__styleguide/quoting", label: "Quoting" },
  { href: "/__styleguide/messaging", label: "Messaging" },
  { href: "/__styleguide/orders", label: "Orders" },
  { href: "/__styleguide/fulfilment", label: "Fulfilment" },
  { href: "/__styleguide/money-trust", label: "Money & Trust" },
];

export default function StyleguideLayout({ children }: { children: ReactNode }) {
  assertStyleguideEnabled();
  return (
    <ToastProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[200] focus:rounded-md focus:bg-surface-raised focus:px-4 focus:py-2 focus:shadow-focus"
      >
        Skip to content
      </a>
      <header className="border-b border-line bg-surface-raised">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3 md:px-8">
          <Logo />
          <nav aria-label="Design system sections">
            <ul className="flex flex-wrap gap-x-5 gap-y-1">
              {links.map((l) => (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    className="t-body-strong inline-flex min-h-10 items-center rounded-sm text-ink hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <p className="t-small ml-auto text-ink-muted">Not available in production</p>
        </div>
      </header>
      <main id="main" className="mx-auto flex max-w-[1280px] flex-col gap-12 px-4 py-8 md:px-8">
        {children}
      </main>
    </ToastProvider>
  );
}
