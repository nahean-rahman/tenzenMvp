"use client";
import { useDisplayUnits } from "@/components/units/display-units";
import { Building2, Heart } from "lucide-react";
import Link from "@/components/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  CardGrid,
  EmptyState,
  InlineAlert,
  ProductCard,
  SaveToggle,
  SortSelect,
  SupplierCard,
  useToast,
} from "@tenzen/ui";
import {
  productCardProps,
  supplierCardProps,
  supplierHref,
  type ProductCardDto,
  type SupplierCardDto,
} from "@/components/discovery/catalog-view";
import {
  PRODUCT_CARD_INQUIRY_LABEL,
  useInquiryAction,
  type InquiryTarget,
} from "@/components/inquiry";
import {
  describeFailure,
  listSavedItems,
  saveItem,
  unsaveItem,
  type ApiFailure,
  type SavedItem,
  type SavedItemSort,
  type SavedItemType,
} from "../api";
import { PanelLoadFailure, SessionExpired } from "../states";
import { focusItemSoon } from "./focus";

const PAGE = 24;

const SORT_OPTIONS = [
  { value: "recent", label: "Recently Saved" },
  { value: "price_asc", label: "Price: Low to High" },
] as const satisfies readonly { value: SavedItemSort; label: string }[];

type Load =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: SavedItem[]; nextCursor: string | null; total: number };

const NOUN: Record<SavedItemType, { one: string; many: string }> = {
  product: { one: "product", many: "products" },
  supplier: { one: "supplier", many: "suppliers" },
};

const nameOf = (i: SavedItem) => i.product?.name ?? i.supplier?.name ?? i.itemId;

function SavedProductCard({
  p,
  unsave,
}: {
  p: ProductCardDto;
  unsave: { pending: boolean; onUnsave: () => void } | null;
}) {
  const units = useDisplayUnits();
  const target = useMemo<InquiryTarget>(
    () => ({
      supplier: { id: p.supplier.id, name: p.supplier.name, href: supplierHref(p.supplier) },
      product: { id: p.id, name: p.name, imageUrl: p.thumbnailUrl, unit: p.unit, moq: p.moq },
    }),
    [p],
  );
  const inquiry = useInquiryAction(target, { resume: false, label: PRODUCT_CARD_INQUIRY_LABEL });
  return (
    <ProductCard
      {...productCardProps(p, units)}
      headingLevel={2}
      linkComponent={Link}
      {...(unsave
        ? {
            saveSlot: (
              <span data-testid="unsave" data-item-id={p.id}>
                <SaveToggle
                  itemName={p.name}
                  saved
                  pending={unsave.pending}
                  onToggle={(next) => {
                    if (!next) unsave.onUnsave();
                  }}
                />
              </span>
            ),
          }
        : {})}
      primaryAction={inquiry}
    />
  );
}

function SavedSupplierCard({
  s,
  unsave,
}: {
  s: SupplierCardDto;
  unsave: { pending: boolean; onUnsave: () => void } | null;
}) {
  const target = useMemo<InquiryTarget>(
    () => ({ supplier: { id: s.id, name: s.name, href: supplierHref(s) } }),
    [s],
  );
  const inquiry = useInquiryAction(target, { resume: false });
  return (
    <SupplierCard
      {...supplierCardProps(s)}
      headingLevel={2}
      linkComponent={Link}
      {...(unsave
        ? {
            saveSlot: (
              <span data-testid="unsave" data-item-id={s.id}>
                <SaveToggle
                  itemName={s.name}
                  saved
                  pending={unsave.pending}
                  onToggle={(next) => {
                    if (!next) unsave.onUnsave();
                  }}
                />
              </span>
            ),
          }
        : {})}
      primaryAction={inquiry}
    />
  );
}

/**
 * WF-012 saved products (`tab=products`) and saved suppliers (`tab=suppliers`, spec 03 §C): SAVE-01 newest first with
 * "Load more" (keyset cursor), the filled heart unsaves (SAVE-03) with Undo (SAVE-02), "Send Inquiry" through the
 * shared inquiry modal (INQ-01, disabled with the reason for Viewers). Items that are no longer public are omitted by
 * the server (BR-DISC-02) and come back when public again. Lists, Compare and "Post RFQ from Saved" are not built
 * (FF_SAVED_LISTS off, B-38). Focus: after a removal it moves to the next card (else the previous one, else the empty
 * state); after "Load more" to the first new card.
 */
export function SavedItemsPanel({
  type,
  currency,
  readOnly,
}: {
  type: SavedItemType;
  currency: string | null;
  /** "View as" (impersonation) is read-only: no unsave. */
  readOnly: boolean;
}) {
  const { toast } = useToast();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [more, setMore] = useState<{ busy: boolean; failure: ApiFailure | null }>({
    busy: false,
    failure: null,
  });
  const [sessionEnded, setSessionEnded] = useState(false);
  // R-3 (WF-012): products sort by recently saved or by price; suppliers keep the saved order.
  const [sort, setSort] = useState<SavedItemSort>("recent");
  const rootRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | "empty" | null>(null);
  const seq = useRef(0);
  const noun = NOUN[type];
  const next = `/buyer/saved?tab=${type === "product" ? "products" : "suppliers"}`;

  /** SAVE-01 first page (the caller shows the skeleton first when retrying). */
  const fetchFirst = useCallback(async () => {
    const n = ++seq.current;
    const r = await listSavedItems({
      itemType: type,
      limit: PAGE,
      currency,
      ...(type === "product" ? { sort } : {}),
    });
    if (n !== seq.current) return;
    setLoad(
      r.ok
        ? {
            state: "ready",
            items: r.data.items,
            nextCursor: r.data.nextCursor,
            total: type === "product" ? r.data.counts.products : r.data.counts.suppliers,
          }
        : { state: "error", failure: r },
    );
  }, [type, currency, sort]);

  useEffect(() => {
    void fetchFirst();
  }, [fetchFirst]);

  // Move focus once the list re-rendered after a removal, an undo or "Load more".
  useEffect(() => {
    const target = focusNext.current;
    if (!target || load.state !== "ready") return;
    focusNext.current = null;
    focusItemSoon(rootRef.current, target);
  });

  // The latest list, for computing neighbours outside state updaters.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  const loadMore = async () => {
    const cur = loadRef.current;
    if (cur.state !== "ready" || !cur.nextCursor) return;
    setMore({ busy: true, failure: null });
    const r = await listSavedItems({
      itemType: type,
      limit: PAGE,
      currency,
      cursor: cur.nextCursor,
      // The cursor is only valid with the sort that issued it.
      ...(type === "product" ? { sort } : {}),
    });
    if (!r.ok) {
      if (r.status === 401) setSessionEnded(true);
      setMore({ busy: false, failure: r });
      return;
    }
    setMore({ busy: false, failure: null });
    const now = loadRef.current;
    if (now.state !== "ready") return;
    const known = new Set(now.items.map((i) => i.id));
    const fresh = r.data.items.filter((i) => !known.has(i.id));
    focusNext.current = fresh[0]?.itemId ?? null;
    setLoad({
      ...now,
      items: [...now.items, ...fresh],
      nextCursor: r.data.nextCursor,
      total: type === "product" ? r.data.counts.products : r.data.counts.suppliers,
    });
  };

  const setBusy = (id: string, on: boolean) =>
    setPending((prev) => {
      const s = new Set(prev);
      if (on) s.add(id);
      else s.delete(id);
      return s;
    });

  const undo = async (item: SavedItem, index: number) => {
    const r = await saveItem(item.itemType, item.itemId);
    if (!r.ok) {
      if (r.status === 401) setSessionEnded(true);
      toast({
        tone: "error",
        title: `We couldn't save ${nameOf(item)} again`,
        description: describeFailure(r, "save"),
      });
      return;
    }
    const now = loadRef.current;
    if (now.state === "ready" && !now.items.some((i) => i.itemId === item.itemId)) {
      // SAVE-02 answers with the card; keep the old card if the item changed meanwhile (no card in the answer).
      const restored: SavedItem =
        r.data.product || r.data.supplier ? r.data : { ...item, id: r.data.id };
      const items = [...now.items];
      items.splice(Math.min(index, items.length), 0, restored);
      focusNext.current = restored.itemId;
      setLoad({ ...now, items, total: now.total + 1 });
    }
    toast({ tone: "success", title: `Saved ${nameOf(item)} again` });
  };

  const remove = async (item: SavedItem) => {
    if (pending.has(item.id)) return;
    setBusy(item.id, true);
    const r = await unsaveItem(item.id);
    setBusy(item.id, false);
    // 404: already removed elsewhere (another tab), which is the state the buyer asked for.
    if (!r.ok && r.status !== 404) {
      if (r.status === 401) setSessionEnded(true);
      toast({
        tone: "error",
        title: `We couldn't remove ${nameOf(item)}`,
        description: describeFailure(r, "remove"),
      });
      return;
    }
    const now = loadRef.current;
    if (now.state !== "ready") return;
    const index = now.items.findIndex((i) => i.id === item.id);
    if (index < 0) return;
    const items = now.items.filter((i) => i.id !== item.id);
    const neighbour = items[index] ?? items[index - 1];
    focusNext.current = neighbour ? neighbour.itemId : "empty";
    setLoad({ ...now, items, total: Math.max(0, now.total - 1) });
    toast({
      tone: "info",
      title: `Removed ${nameOf(item)} from saved`,
      action: { label: "Undo", onAction: () => void undo(item, index) },
    });
  };

  if (load.state === "loading") {
    return (
      <CardGrid
        kind={type === "product" ? "products" : "suppliers"}
        label={`Saved ${noun.many}`}
        loading
        loadingCount={type === "product" ? 8 : 4}
      />
    );
  }
  if (load.state === "error") {
    return (
      <PanelLoadFailure
        failure={load.failure}
        onRetry={() => {
          setLoad({ state: "loading" });
          void fetchFirst();
        }}
        resource={`your saved ${noun.many}`}
        next={next}
      />
    );
  }

  const { items, total, nextCursor } = load;
  return (
    <div ref={rootRef} className="flex flex-col gap-4" data-testid={`saved-${noun.many}`}>
      {sessionEnded ? <SessionExpired next={next} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="t-body text-ink-muted" aria-live="polite" data-testid="saved-count">
          {total === 1
            ? `1 ${noun.one} saved.`
            : `${total.toLocaleString("en-US")} ${noun.many} saved.`}
          {total > 0
            ? sort === "price_asc"
              ? " Lowest price first."
              : " Most recently saved first."
            : ""}
        </p>
        {type === "product" && total > 1 ? (
          <div data-testid="saved-sort">
            <SortSelect
              options={SORT_OPTIONS}
              value={sort}
              onValueChange={(v) => {
                const next: SavedItemSort = v === "price_asc" ? "price_asc" : "recent";
                if (next === sort) return;
                // Keep the list (and focus on this control) until the re-sorted first page arrives.
                setMore({ busy: false, failure: null });
                setSort(next);
              }}
            />
          </div>
        ) : null}
      </div>
      {items.length === 0 ? (
        <div
          tabIndex={-1}
          data-focus-empty
          className="rounded-lg outline-none focus-visible:shadow-focus"
        >
          {type === "product" ? (
            <EmptyState
              icon={<Heart size={24} />}
              title="No saved products yet"
              description="Save products from search results or product pages to compare them later."
              action={
                <Button asChild variant="primary">
                  <Link href="/search?type=products" data-testid="saved-empty-cta">
                    Browse Products
                  </Link>
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<Building2 size={24} />}
              title="No saved suppliers yet"
              description="Save suppliers from the supplier directory or their profiles to contact them later."
              action={
                <Button asChild variant="primary">
                  <Link href="/suppliers" data-testid="saved-empty-cta">
                    Find Suppliers
                  </Link>
                </Button>
              }
            />
          )}
        </div>
      ) : (
        <CardGrid kind={type === "product" ? "products" : "suppliers"} label={`Saved ${noun.many}`}>
          {items.map((item) => {
            const unsave = readOnly
              ? null
              : { pending: pending.has(item.id), onUnsave: () => void remove(item) };
            return (
              <div
                key={item.id}
                data-testid="saved-item"
                data-item-id={item.itemId}
                className="h-full"
              >
                {item.product ? (
                  <SavedProductCard p={item.product} unsave={unsave} />
                ) : item.supplier ? (
                  <SavedSupplierCard s={item.supplier} unsave={unsave} />
                ) : null}
              </div>
            );
          })}
        </CardGrid>
      )}
      {more.failure && more.failure.status !== 401 ? (
        <InlineAlert tone="error" title={`We couldn't load more ${noun.many}`}>
          {describeFailure(more.failure, "load")}
        </InlineAlert>
      ) : null}
      {nextCursor ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            loading={more.busy}
            onClick={() => void loadMore()}
            data-testid="saved-load-more"
          >
            Load More {noun.many === "products" ? "Products" : "Suppliers"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
