"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@tenzen/ui";

export interface SupplierSettingsTab {
  href: string;
  label: string;
}

/**
 * Supplier settings tabs as links (03 §D routes), the same pattern as the buyer WF-029 strip: `aria-current="page"` marks
 * the open tab and the strip scrolls sideways on narrow screens instead of wrapping.
 */
export function SupplierSettingsNav({ tabs }: { tabs: readonly SupplierSettingsTab[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Supplier settings" data-testid="supplier-settings-nav">
      <ul className="flex gap-6 overflow-x-auto border-b border-line">
        {tabs.map((t) => {
          const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
          return (
            <li key={t.href} className="shrink-0">
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "t-body-strong -mb-px inline-flex min-h-11 items-center border-b-2 border-transparent px-1 whitespace-nowrap text-ink-muted @2xl:min-h-10",
                  "rounded-t-sm transition-colors duration-(--duration-base) hover:text-ink",
                  "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                  active && "border-brand-orange text-ink",
                )}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
