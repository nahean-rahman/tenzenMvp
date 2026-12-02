"use client";
import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { cn } from "@tenzen/ui";
import { NavIconGlyph } from "./icons";
import { bottomNav, type MarketplaceGates, type MarketplaceViewer } from "./nav-config";
import { useGlobalSearch } from "./search";

const itemClass = (active: boolean) =>
  cn(
    "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] leading-4 font-semibold",
    "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
    active ? "text-brand-orange-ink" : "text-ink-muted hover:text-ink",
  );

function isActive(key: string, href: string, pathname: string): boolean {
  if (key === "home") return pathname === "/";
  if (key === "account") return pathname.startsWith("/buyer/settings");
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * WF-111 buyer bottom navigation (spec 03 Mobile): Home · Search · RFQs · Orders · Account. Below 768px only.
 * RFQs / Orders become Saved / Support while their D2 release switch is off. Search opens the full-screen search
 * overlay; Account goes to sign-in for visitors. Signed in, only the slots the caller's role can open show (M3 D4).
 */
export function BottomNav({
  viewer,
  gates,
}: {
  /** Omitted: a visitor (buyer slots go to sign-in). */
  viewer?: MarketplaceViewer | undefined;
  gates?: Partial<MarketplaceGates>;
}) {
  const pathname = usePathname();
  const { openSearch } = useGlobalSearch();
  return (
    <nav
      aria-label="Primary"
      data-testid="bottom-nav"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface-raised pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="flex">
        {bottomNav(gates, viewer).map((item) => {
          const active = isActive(item.key, item.href, pathname);
          const content = (
            <>
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-4 top-0 h-0.5 rounded-pill bg-brand-orange"
                />
              ) : null}
              <NavIconGlyph name={item.icon} size={22} />
              {item.label}
            </>
          );
          if (item.key === "search") {
            return (
              <li key={item.key} className="flex flex-1">
                <button type="button" onClick={() => openSearch()} className={itemClass(false)}>
                  {content}
                </button>
              </li>
            );
          }
          // Visitors' buyer-workspace slots already point at sign-in (bottomNav).
          const href = item.href;
          return (
            <li key={item.key} className="flex flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={itemClass(active)}
              >
                {content}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
