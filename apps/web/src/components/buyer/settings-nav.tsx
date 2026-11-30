"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "@tenzen/ui";

/**
 * WF-029 settings tabs as links (spec 04 §13 tab list, spec 03 §C routes; Team per CTO decision D5). Each tab is a
 * route, so the browser back button, deep links and the server page guards work per tab. `aria-current="page"`
 * marks the open tab; the strip scrolls sideways on narrow screens instead of wrapping, and scrolls the open tab
 * into view (review UX-16: Team, Security, Notifications and Region were cut off at 375 px).
 */
export const SETTINGS_TABS = [
  { href: "/buyer/settings/profile", label: "My Details" },
  { href: "/buyer/settings/company", label: "Company" },
  { href: "/buyer/settings/addresses", label: "Addresses" },
  { href: "/buyer/settings/team", label: "Team" },
  { href: "/buyer/settings/security", label: "Security" },
  { href: "/buyer/settings/notifications", label: "Notifications" },
  { href: "/buyer/settings/region", label: "Language & Region" },
] as const;

export function SettingsNav() {
  const pathname = usePathname();
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !tab) return;
    // Scroll only the strip (not the page): centre the open tab when it is outside the visible part.
    const t = tab.getBoundingClientRect();
    const r = list.getBoundingClientRect();
    if (t.left < r.left || t.right > r.right) {
      const l = t.left - r.left + list.scrollLeft;
      list.scrollLeft = Math.max(0, l - (list.clientWidth - t.width) / 2);
    }
  }, [pathname]);
  return (
    <nav aria-label="Account settings" data-testid="settings-nav">
      <ul ref={listRef} className="flex gap-6 overflow-x-auto border-b border-line">
        {SETTINGS_TABS.map((t) => {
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
