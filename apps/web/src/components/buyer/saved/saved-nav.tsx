import Link from "@/components/link";
import { cn } from "@tenzen/ui";
import type { SavedTab } from "./saved-search-view";

/**
 * `/buyer/saved` tabs as links (`?tab=`), so deep links (the saved-search alert), the back button and the server page
 * guard work per tab. Searches only while FF_SAVED_SEARCHES is on (D-10). Lists (FF_SAVED_LISTS) are not built.
 */
export function SavedNav({
  active,
  searchesEnabled,
}: {
  active: SavedTab;
  searchesEnabled: boolean;
}) {
  const tabs: { tab: SavedTab; label: string }[] = [
    { tab: "products", label: "Products" },
    { tab: "suppliers", label: "Suppliers" },
    ...(searchesEnabled ? [{ tab: "searches" as const, label: "Searches & Filters" }] : []),
  ];
  return (
    <nav aria-label="Saved items" data-testid="saved-nav">
      <ul className="flex gap-6 overflow-x-auto border-b border-line">
        {tabs.map((t) => (
          <li key={t.tab} className="shrink-0">
            <Link
              href={`/buyer/saved?tab=${t.tab}`}
              aria-current={active === t.tab ? "page" : undefined}
              data-testid={`saved-tab-${t.tab}`}
              className={cn(
                "t-body-strong -mb-px inline-flex min-h-11 items-center border-b-2 border-transparent px-1 whitespace-nowrap text-ink-muted md:min-h-10",
                "rounded-t-sm transition-colors duration-(--duration-base) hover:text-ink",
                "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                active === t.tab && "border-brand-orange text-ink",
              )}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
