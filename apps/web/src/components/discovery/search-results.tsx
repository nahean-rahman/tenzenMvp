"use client";
import Link from "@/components/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useTransition } from "react";
import {
  CardGrid,
  ErrorState,
  ProductCard,
  ScrollStrip,
  SectionHeader,
  SupplierCard,
  ViewToggle,
  formatPriceRange,
} from "@tenzen/ui";
import {
  PRODUCT_CARD_INQUIRY_LABEL,
  useInquiryAction,
  type ActionViewer,
  type InquiryTarget,
} from "@/components/inquiry";
import { useRequestOrder } from "@/components/buyer/orders/request-order";
import {
  productCardProps,
  supplierCardProps,
  supplierHref,
  type ProductCardDto,
  type SupplierCardDto,
} from "./catalog-view";
import { SaveButton } from "./save-actions";

/**
 * PERF B1/B2: the first row of cards is above the fold (2 product cards at 375, 4 on desktop; 1–3 supplier cards):
 * their images load eagerly with high fetch priority, the rest stay lazy.
 */
export const PRIORITY_CARDS = 4;
export const PRIORITY_SUPPLIER_CARDS = 3;

/** Inquiry target of a product card (INQ-01 modal, shared with the product page). */
function productTarget(p: ProductCardDto, priceText: string | null): InquiryTarget {
  return {
    supplier: { id: p.supplier.id, name: p.supplier.name, href: supplierHref(p.supplier) },
    product: {
      id: p.id,
      name: p.name,
      imageUrl: p.thumbnailUrl,
      unit: p.unit,
      moq: p.moq,
      priceText,
    },
  };
}

function SearchProductCard({
  p,
  view,
  orderViewer,
  priority,
}: {
  p: ProductCardDto;
  view: "grid" | "list";
  /** Who may use "Request order"; null while FF_RELEASE_M4_ORDERS is off (no action). */
  orderViewer: ActionViewer | null;
  priority: boolean;
}) {
  const props = productCardProps(p);
  const priceText = props.price
    ? `${formatPriceRange(props.price)}${props.price.unit ? ` / ${props.price.unit}` : ""}`
    : null;
  const target = useMemo(() => productTarget(p, priceText), [p, priceText]);
  const contact = useInquiryAction(target, { label: PRODUCT_CARD_INQUIRY_LABEL });
  const order = useRequestOrder(
    { supplierId: p.supplier.id, productId: p.id, quantity: p.moq ?? null },
    orderViewer ?? { kind: "denied", reason: "" },
  );
  return (
    <ProductCard
      {...props}
      priority={priority}
      variant={view}
      linkComponent={Link}
      saveSlot={<SaveButton type="product" id={p.id} name={p.name} />}
      primaryAction={contact}
      {...(orderViewer ? { secondaryAction: order } : {})}
    />
  );
}

/**
 * WF-003 grid / WF-004 list of product cards (WF-005): the save heart (SAVE-01..03 through SavedItemsProvider),
 * "Contact Supplier" (the shared INQ-01 inquiry modal; guests sign in and come back to it, BR-AUTH-16) and
 * "Request order" (ORD-01, adds the product to the supplier's Draft and opens the cart, CTO D6) only while
 * FF_RELEASE_M4_ORDERS is on (D2; shipped in T4-36).
 */
export function ProductResults({
  items,
  view,
  label,
  orderViewer,
}: {
  items: readonly ProductCardDto[];
  view: "grid" | "list";
  label: string;
  /** Null while FF_RELEASE_M4_ORDERS is off. */
  orderViewer: ActionViewer | null;
}) {
  return (
    <div data-testid="search-results" data-view={view}>
      <CardGrid kind={view === "list" ? "product-list" : "products"} label={label}>
        {items.map((p, i) => (
          <SearchProductCard
            key={p.id}
            p={p}
            view={view}
            orderViewer={orderViewer}
            priority={i < PRIORITY_CARDS}
          />
        ))}
      </CardGrid>
    </div>
  );
}

function SearchSupplierCard({ s, priority }: { s: SupplierCardDto; priority: boolean }) {
  const props = supplierCardProps(s);
  const target = useMemo<InquiryTarget>(
    () => ({ supplier: { id: s.id, name: s.name, href: props.href } }),
    [s.id, s.name, props.href],
  );
  const inquiry = useInquiryAction(target);
  return (
    <SupplierCard
      {...props}
      priority={priority}
      linkComponent={Link}
      saveSlot={<SaveButton type="supplier" id={s.id} name={s.name} />}
      primaryAction={inquiry}
      secondaryAction={{ label: "View Profile", href: props.href }}
    />
  );
}

/** `type=suppliers` results: supplier cards (spec 04 §4) with the save heart, Send Inquiry and View Profile. */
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
        {items.map((s, i) => (
          <SearchSupplierCard key={s.id} s={s} priority={i < PRIORITY_SUPPLIER_CARDS} />
        ))}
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
