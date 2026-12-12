"use client";
import { useDisplayUnits } from "@/components/units/display-units";
import { Share2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "@/components/link";
import { useState, useTransition, type ReactNode } from "react";
import { Button, CardGrid, Pagination, ProductCard, SortSelect, Tabs, useToast } from "@tenzen/ui";
import { SendInquiryButton, useInquiryAction, type InquiryTarget } from "@/components/inquiry";
import { productCardProps, type ProductCardDto } from "./catalog-view";
import { SaveButton } from "./save-actions";

// WF-009 client islands: the profile tabs (URL `?tab=`), the header actions (Send Inquiry / Request Quote behind the
// M3 switch / Save / Share) and the Products tab sort. Permissions are decided on the server (InquiryProvider viewer,
// SavedItemsProvider viewer); INQ-01 and SAVE-* enforce them again.

export interface ProfileTabItem {
  value: string;
  label: string;
  content: ReactNode;
}

/**
 * spec 04 §5 tabs. The active tab lives in the URL (`?tab=products`, Overview is the bare URL) so it can be shared and
 * the server renders it; switching keeps the other parameters and does not scroll.
 */
export function ProfileTabs({ items, value }: { items: ProfileTabItem[]; value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [current, setCurrent] = useState(value);
  const [, startTransition] = useTransition();
  return (
    <Tabs
      label="Supplier profile sections"
      items={items}
      value={current}
      onValueChange={(v) => {
        setCurrent(v);
        const sp = new URLSearchParams(searchParams.toString());
        if (v === "overview") sp.delete("tab");
        else sp.set("tab", v);
        const qs = sp.toString();
        startTransition(() =>
          router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }),
        );
      }}
    />
  );
}

/** A link that opens another profile tab (e.g. "View all products") without a full navigation. */
export function TabLink({ tab, children }: { tab: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sp = new URLSearchParams(searchParams.toString());
  sp.set("tab", tab);
  const href = `${pathname}?${sp.toString()}`;
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        router.push(href, { scroll: false });
        // Move focus to the newly selected tab so keyboard users land in the right place.
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[role=tab][data-state=active]`)?.focus(),
        );
      }}
      className="t-body-strong rounded-sm text-brand-orange-ink underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
    >
      {children}
    </a>
  );
}

export function ProfileActions({
  target,
  requestQuote,
  canAct,
}: {
  target: InquiryTarget;
  /** D3: "Request Quote" per the server's `actions.requestQuote`. */
  requestQuote: boolean;
  /** CATL-06 `actions.sendInquiry` / `actions.save`: false for an unverified profile (BR-VER-15 notice). */
  canAct: boolean;
}) {
  const { toast } = useToast();
  const share = async () => {
    const url = window.location.origin + window.location.pathname;
    try {
      if (
        typeof navigator.share === "function" &&
        window.matchMedia("(max-width: 767px)").matches
      ) {
        await navigator.share({ title: target.supplier.name, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast({
        tone: "success",
        title: "Link copied",
        description: "Paste it anywhere to share this supplier.",
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      toast({ tone: "error", title: "We couldn't copy the link", description: url });
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="profile-actions">
      {canAct ? (
        <>
          {requestQuote ? (
            <SendInquiryButton
              target={target}
              quote
              label="Request Quote"
              variant="outline"
              resume={false}
              data-testid="profile-request-quote"
            />
          ) : null}
          <SendInquiryButton target={target} variant="primary" data-testid="profile-send-inquiry" />
          <SaveButton type="supplier" id={target.supplier.id} name={target.supplier.name} />
        </>
      ) : null}
      <Button variant="ghost" onClick={share} data-testid="profile-share">
        <Share2 aria-hidden="true" size={16} />
        Share
      </Button>
    </div>
  );
}

/** Products tab sort (CATL-07 `sort`), written to `psort` in the URL; the first page is shown after a change. */
export function CatalogSort({ value }: { value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();
  return (
    <SortSelect
      options={[
        { value: "newest", label: "Newest" },
        { value: "price_asc", label: "Price: low to high" },
        { value: "price_desc", label: "Price: high to low" },
        { value: "moq_asc", label: "MOQ: low to high" },
      ]}
      value={value}
      onValueChange={(v) => {
        const sp = new URLSearchParams(searchParams.toString());
        if (v && v !== "newest") sp.set("psort", v);
        else sp.delete("psort");
        sp.delete("ppage");
        sp.set("tab", "products");
        startTransition(() => router.replace(`${pathname}?${sp.toString()}`, { scroll: false }));
      }}
    />
  );
}

function ProfileProductCard({
  p,
  supplier,
}: {
  p: ProductCardDto;
  supplier: InquiryTarget["supplier"];
}) {
  const units = useDisplayUnits();
  const props = productCardProps(p, units);
  // The card already sits on this supplier's profile: no link back to it.
  const supplierLine = { ...props.supplier };
  delete supplierLine.href;
  const inquiry = useInquiryAction({
    supplier,
    product: {
      id: p.id,
      name: p.name,
      imageUrl: p.thumbnailUrl,
      unit: p.unit,
      moq: p.moq,
    },
  });
  return (
    <ProductCard
      {...props}
      supplier={supplierLine}
      linkComponent={Link}
      saveSlot={<SaveButton type="product" id={p.id} name={p.name} />}
      primaryAction={inquiry}
    />
  );
}

/** The supplier's public products (CATL-07) as product cards with Save and Send Inquiry. */
export function ProfileProductGrid({
  items,
  supplier,
  label,
  canAct,
}: {
  items: readonly ProductCardDto[];
  supplier: InquiryTarget["supplier"];
  label: string;
  canAct: boolean;
}) {
  const units = useDisplayUnits();
  return (
    <CardGrid kind="products" label={label}>
      {items.map((p) =>
        canAct ? (
          <ProfileProductCard key={p.id} p={p} supplier={supplier} />
        ) : (
          <ProductCard key={p.id} {...productCardProps(p, units)} linkComponent={Link} />
        ),
      )}
    </CardGrid>
  );
}

/** Products tab pages (`ppage`, real links; the other parameters are kept). */
export function CatalogPagination({ page, pageCount }: { page: number; pageCount: number }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return (
    <Pagination
      page={page}
      pageCount={pageCount}
      linkComponent={Link}
      label="Supplier product pages"
      hrefForPage={(n) => {
        const sp = new URLSearchParams(searchParams.toString());
        sp.set("tab", "products");
        if (n > 1) sp.set("ppage", String(n));
        else sp.delete("ppage");
        return `${pathname}?${sp.toString()}`;
      }}
    />
  );
}
