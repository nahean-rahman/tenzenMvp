"use client";
import { useDisplayUnits } from "@/components/units/display-units";
import { History } from "lucide-react";
import Link from "@/components/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, CardGrid, DateText, EmptyState, InlineAlert, ProductCard } from "@tenzen/ui";
import {
  productCardProps,
  supplierHref,
  type ProductCardDto,
} from "@/components/discovery/catalog-view";
import { SaveButton } from "@/components/discovery/save-actions";
import {
  PRODUCT_CARD_INQUIRY_LABEL,
  useInquiryAction,
  type InquiryTarget,
} from "@/components/inquiry";
import { describeFailure, listRecentlyViewed, type ApiFailure, type RecentView } from "../api";
import { PanelLoadFailure, SessionExpired } from "../states";
import { focusItemSoon } from "./focus";

const PAGE = 24;
const NEXT = "/buyer/recent";

type Load =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: RecentView[]; nextCursor: string | null };

function RecentCard({ p, canSave }: { p: ProductCardDto; canSave: boolean }) {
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
      {...(canSave ? { saveSlot: <SaveButton type="product" id={p.id} name={p.name} /> } : {})}
      primaryAction={inquiry}
    />
  );
}

/**
 * `/buyer/recent` (F-DISC-15, spec 03 §C; no WF): RECV-01 newest first with "Load more". Each card keeps the save
 * heart (SAVE-01..03 through SavedItemsProvider) and "Send Inquiry" (INQ-01). Products that are no longer public are
 * omitted by the server (BR-DISC-02). Views are recorded by the product page (RECV-02, BR-DISC-03).
 */
export function RecentList({ currency, canSave }: { currency: string | null; canSave: boolean }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState<{ busy: boolean; failure: ApiFailure | null }>({
    busy: false,
    failure: null,
  });
  const rootRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const seq = useRef(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  const fetchFirst = useCallback(async () => {
    const n = ++seq.current;
    const r = await listRecentlyViewed({ limit: PAGE, currency });
    if (n !== seq.current) return;
    setLoad(
      r.ok
        ? { state: "ready", items: r.data.items, nextCursor: r.data.nextCursor }
        : { state: "error", failure: r },
    );
  }, [currency]);

  useEffect(() => {
    void fetchFirst();
  }, [fetchFirst]);

  useEffect(() => {
    const target = focusNext.current;
    if (!target || load.state !== "ready") return;
    focusNext.current = null;
    focusItemSoon(rootRef.current, target);
  });

  const loadMore = async () => {
    const cur = loadRef.current;
    if (cur.state !== "ready" || !cur.nextCursor) return;
    setMore({ busy: true, failure: null });
    const r = await listRecentlyViewed({ limit: PAGE, currency, cursor: cur.nextCursor });
    if (!r.ok) {
      setMore({ busy: false, failure: r });
      return;
    }
    setMore({ busy: false, failure: null });
    const now = loadRef.current;
    if (now.state !== "ready") return;
    const known = new Set(now.items.map((i) => i.productId));
    const fresh = r.data.items.filter((i) => !known.has(i.productId));
    focusNext.current = fresh[0]?.productId ?? null;
    setLoad({ ...now, items: [...now.items, ...fresh], nextCursor: r.data.nextCursor });
  };

  if (load.state === "loading")
    return <CardGrid kind="products" label="Recently viewed products" loading />;
  if (load.state === "error") {
    return (
      <PanelLoadFailure
        failure={load.failure}
        onRetry={() => {
          setLoad({ state: "loading" });
          void fetchFirst();
        }}
        resource="your recently viewed products"
        next={NEXT}
      />
    );
  }

  return (
    <div ref={rootRef} className="flex flex-col gap-4" data-testid="recent-list">
      {more.failure?.status === 401 ? <SessionExpired next={NEXT} /> : null}
      {load.items.length === 0 ? (
        <EmptyState
          icon={<History size={24} />}
          title="No recently viewed products"
          description="Products you open are listed here, newest first, so you can find them again."
          action={
            <Button asChild variant="primary">
              <Link href="/search?type=products" data-testid="recent-empty-cta">
                Browse Products
              </Link>
            </Button>
          }
        />
      ) : (
        <CardGrid kind="products" label="Recently viewed products">
          {load.items.map((v) => (
            <div
              key={v.productId}
              data-testid="recent-item"
              data-item-id={v.productId}
              className="flex h-full flex-col gap-1"
            >
              <div className="min-h-0 flex-1">
                <RecentCard p={v.product} canSave={canSave} />
              </div>
              <p className="t-small px-1 text-ink-muted">
                Viewed <DateText value={v.viewedAt} />
              </p>
            </div>
          ))}
        </CardGrid>
      )}
      {more.failure && more.failure.status !== 401 ? (
        <InlineAlert tone="error" title="We couldn't load more products">
          {describeFailure(more.failure, "load")}
        </InlineAlert>
      ) : null}
      {load.nextCursor ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            loading={more.busy}
            onClick={() => void loadMore()}
            data-testid="recent-load-more"
          >
            Load More Products
          </Button>
        </div>
      ) : null}
    </div>
  );
}
