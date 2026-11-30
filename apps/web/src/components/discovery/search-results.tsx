"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import {
  CardGrid,
  ErrorState,
  ProductCard,
  ScrollStrip,
  SectionHeader,
  SupplierCard,
  ViewToggle,
} from "@tenzen/ui";
import {
  productCardProps,
  productHref,
  supplierCardProps,
  type ProductCardDto,
  type SupplierCardDto,
} from "./catalog-view";
import { SaveButton } from "./save-actions";

/**
 * WF-003 grid / WF-004 list of product cards (WF-005): the save heart (SAVE-01..03 through SavedItemsProvider),
 * "Contact Supplier" (opens the product page, where the inquiry is sent) and "Request order" only while
 * FF_RELEASE_M4_ORDERS is on (D2; its target ships in M4).
 */
export function ProductResults({
  items,
  view,
  label,
  orders,
}: {
  items: readonly ProductCardDto[];
  view: "grid" | "list";
  label: string;
  orders: boolean;
}) {
  return (
    <div data-testid="search-results" data-view={view}>
      <CardGrid kind={view === "list" ? "product-list" : "products"} label={label}>
        {items.map((p) => {
          const props = productCardProps(p);
          return (
            <ProductCard
              key={p.id}
              {...props}
              variant={view}
              linkComponent={Link}
              saveSlot={<SaveButton type="product" id={p.id} name={p.name} />}
              primaryAction={{ label: "Contact Supplier", href: productHref(p) }}
              {...(orders
                ? {
                    secondaryAction: {
                      label: "Request order",
                      href: `/buyer/orders/new?${new URLSearchParams({ product: p.id }).toString()}`,
                    },
                  }
                : {})}
            />
          );
        })}
      </CardGrid>
    </div>
  );
}

/** `type=suppliers` results: supplier cards (spec 04 §4) with the save heart and View Profile. */
export function SupplierResults({
  items,
  label,
}: {
  items: readonly SupplierCardDto[];
  label: string;
}) {
  return (
    <div data-testid="search-results" data-view="suppliers">
      <CardGrid kind="suppliers" label={label}>
        {items.map((s) => {
          const props = supplierCardProps(s);
          return (
            <SupplierCard
              key={s.id}
              {...props}
              linkComponent={Link}
              saveSlot={<SaveButton type="supplier" id={s.id} name={s.name} />}
              secondaryAction={{ label: "View Profile", href: props.href }}
            />
          );
        })}
      </CardGrid>
    </div>
  );
}

/** Grid | List (URL `view`; grid is the default and leaves the URL). Keeps the page; back / forward restore it. */
export function SearchViewToggle({ view }: { view: "grid" | "list" }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();
  return (
    <div data-testid="view-toggle">
      <ViewToggle
        value={view}
        onValueChange={(v) => {
          const sp = new URLSearchParams(searchParams.toString());
          if (v === "list") sp.set("view", "list");
          else sp.delete("view");
          const qs = sp.toString();
          startTransition(() =>
            router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }),
          );
        }}
      />
    </div>
  );
}

/** Error state with Try Again (re-runs the server render) and the reference support can look up. */
export function RetryError({ errorRef, title }: { errorRef: string; title: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div data-testid="search-error" aria-busy={pending || undefined}>
      <ErrorState
        title={title}
        message="Something went wrong on our side. Try again in a moment."
        errorRef={errorRef}
        onRetry={() => startTransition(() => router.refresh())}
        supportHref="/help"
        headingLevel={2}
      />
    </div>
  );
}

/** F-DISC-15 "Recently viewed" strip for signed-in buyers (RECV-01, BR-DISC-02: public products only). */
export function RecentlyViewedStrip({ items }: { items: readonly ProductCardDto[] }) {
  if (!items.length) return null;
  return (
    <section
      aria-labelledby="search-recent-heading"
      className="flex flex-col gap-3"
      data-testid="search-recently-viewed"
    >
      <SectionHeader id="search-recent-heading" title="Recently viewed" />
      <ScrollStrip label="Recently viewed products">
        {items.map((p) => (
          <ProductCard
            key={p.id}
            {...productCardProps(p)}
            variant="grid"
            linkComponent={Link}
            saveSlot={<SaveButton type="product" id={p.id} name={p.name} />}
          />
        ))}
      </ScrollStrip>
    </section>
  );
}
