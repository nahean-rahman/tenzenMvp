"use client";
// Admin settings frame (03 §E, 06 §14): the section list beside the open section, as links with aria-current, once the
// content area is 1152 px wide (above 1440 px with the console sidebar, so settings tables keep their width at 1280 and
// 1440, UX-34); narrower it is a sideways-scrolling strip above the content (spec 10, no hamburger inside the page). The index page
// `/admin/settings` is itself the section list, so it renders without the frame.
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@tenzen/ui";

export interface SettingsNavItem {
  id: string;
  href: string;
  label: string;
}

export function SettingsFrame({ sections, children }: { sections: readonly SettingsNavItem[]; children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/admin/settings" || sections.length === 0) return <>{children}</>;
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6 @6xl:flex-row @6xl:items-start" data-testid="settings-frame">
      <nav aria-label="Settings sections" className="min-w-0 @6xl:sticky @6xl:top-4 @6xl:w-60 @6xl:shrink-0" data-testid="settings-nav">
        <Link
          href="/admin/settings"
          className="t-label-caps mb-2 hidden rounded-sm text-ink-muted uppercase hover:text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent @6xl:inline-block"
        >
          All settings
        </Link>
        <ul className="m-0 flex list-none gap-1 overflow-x-auto border-b border-line p-0 pb-1 @6xl:flex-col @6xl:overflow-visible @6xl:border-b-0 @6xl:pb-0">
          {sections.map((s) => {
            const base = s.href.split("?")[0] ?? s.href;
            const active = pathname === base || pathname.startsWith(`${base}/`);
            return (
              <li key={s.id} className="shrink-0">
                <Link
                  href={s.href}
                  aria-current={active ? "page" : undefined}
                  data-testid={`settings-nav-${s.id}`}
                  className={cn(
                    "t-body inline-flex min-h-11 w-full items-center rounded-md px-3 whitespace-nowrap text-ink hover:bg-neutral-100 @6xl:min-h-10 @6xl:whitespace-normal",
                    "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                    active && "bg-orange-tint-100 font-semibold text-brand-orange-ink",
                  )}
                >
                  {s.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
