"use client";
// WF-024 buyer dashboard (`/buyer`, 04 §7; T4-24), replacing the M2 placeholder. BDASH-01: KPI tiles (active
// inquiries, open RFQs, quotations received, active orders, shipments in transit), "Needs your attention" (quotations
// to decide, revised quotations, deliveries to confirm) plus the Draft orders in the cart (ORD-05, D6), active orders,
// recent RFQs and inquiries. Saved products with "Send inquiry" (SAVE-01, INQ-01; M2 CTO D1) and recently viewed
// (RECV-01) load on their own, so a failure there leaves the rest usable. Order and shipment links appear only while
// FF_RELEASE_M4_ORDERS is on (D11: no visible link before its target is released); before that they are plain text.
// UX-7 (T4-43) adds the rest of 04 §7 and the WF-024 Active Shipments, each from an existing endpoint and loading on its
// own: header Post RFQ + Find Suppliers, Active Shipments with Track All (BSHP-03 `tab=active`), Recent activity (the
// latest order updates, ORD-05 `sort=updated_desc`), Quick actions, and Saved suppliers (SAVE-01 `itemType=supplier`).
import { Heart, History, LayoutDashboard, Truck } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  Button,
  CardGrid,
  DateText,
  EmptyState,
  InlineAlert,
  KpiTile,
  KpiTileGrid,
  Money,
  OrderStatusBadge,
  ProductCard,
  RecordId,
  ShipmentStatusBadge,
  StatusBadge,
  VerificationBadge,
} from "@tenzen/ui";
import Link from "@/components/link";
import {
  productCardProps,
  productHref,
  supplierHref,
  type ProductCardDto,
} from "@/components/discovery/catalog-view";
import {
  InquiryProvider,
  PRODUCT_CARD_INQUIRY_LABEL,
  useInquiryAction,
  type ActionViewer,
  type InquiryTarget,
} from "@/components/inquiry";
import { listOrders, listShipments } from "@/components/buyer/orders/api";
import { dayInstant } from "@/components/buyer/orders/labels";
import { LoadFailure, PageSkeleton, useResource } from "@/components/supplier/states";
import {
  describeFailure,
  draftCount,
  getDashboard,
  listRecentlyViewed,
  listSavedItems,
  type AttentionItem,
  type BuyerDashboard as Data,
} from "./api";

const ORDER_PATHS = ["/buyer/orders", "/buyer/shipments"];

/** A11Y-05 (T4-43): standalone text links get a 44 px target below md (as M3 A11Y-07). */
const TOUCH = "max-md:inline-flex max-md:min-h-11 max-md:items-center";
const SECTION_LINK = `t-body text-ink underline underline-offset-2 ${TOUCH}`;

const ATTENTION_LABEL: Record<AttentionItem["kind"], string> = {
  quotation_decision: "Quotation to review",
  revision_response: "Revised quotation",
  delivery_to_confirm: "Delivery to confirm",
};

/** A link, or plain text while its target is not released yet (order and shipment pages before T4-36). */
function MaybeLink({
  href,
  ordersLive,
  children,
  className,
  testId,
}: {
  href: string;
  ordersLive: boolean;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const gated = ORDER_PATHS.some((p) => href.startsWith(p)) && !ordersLive;
  if (gated)
    return (
      <span className={className} data-testid={testId}>
        {children}
      </span>
    );
  return (
    <Link
      href={href}
      className={`underline-offset-2 hover:underline ${TOUCH} ${className ?? ""}`}
      data-testid={testId}
    >
      {children}
    </Link>
  );
}

function Section({
  id,
  title,
  action,
  children,
  testId,
}: {
  id: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section
      aria-labelledby={`${id}-h`}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
      data-testid={testId}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-h`} className="t-h3 text-ink">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function BuyerDashboardScreen({
  firstName,
  canCreateRfq,
  inquiryViewer,
  quoteRequestEnabled,
  currency,
  ordersLive,
}: {
  firstName: string;
  canCreateRfq: boolean;
  inquiryViewer: ActionViewer;
  quoteRequestEnabled: boolean;
  currency: string | null;
  ordersLive: boolean;
}) {
  const { res, reload } = useResource(getDashboard);
  const drafts = useResource(draftCount);
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="buyer-dashboard"
    >
      <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="t-h1 text-ink [overflow-wrap:anywhere]">
            {firstName ? `Welcome back, ${firstName}` : "Welcome back"}
          </h1>
          <p className="t-body-lg text-ink-muted">
            Your inquiries, RFQs, orders and shipments in one place.
          </p>
        </div>
        {/* 04 §7 header actions: Post RFQ (the one orange action, UX-10) and Find Suppliers (UX-7). */}
        <div className="flex flex-wrap gap-2 self-start md:self-auto">
          {canCreateRfq ? (
            <Button asChild variant="primary">
              <Link href="/buyer/rfqs/new" data-testid="new-rfq">
                Post RFQ
              </Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href="/suppliers" data-testid="find-suppliers">
              Find Suppliers
            </Link>
          </Button>
        </div>
      </header>
      {res.state === "loading" ? (
        <PageSkeleton label="Loading your dashboard" cards={3} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="your dashboard"
          next="/buyer"
          exit={{ href: "/", label: "Go to the Marketplace" }}
        />
      ) : (
        <Overview
          data={res.data}
          drafts={drafts.res.state === "ready" ? drafts.res.data : 0}
          ordersLive={ordersLive}
        />
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        {ordersLive ? <RecentActivity /> : null}
        <div className="flex min-w-0 flex-col gap-6">
          <QuickActions canCreateRfq={canCreateRfq} />
          <SavedSuppliers />
        </div>
      </div>
      <InquiryProvider viewer={inquiryViewer} quoteRequestEnabled={quoteRequestEnabled}>
        <SavedProducts currency={currency} />
      </InquiryProvider>
      <RecentlyViewed currency={currency} />
    </div>
  );
}

/** A section's own load failure: the rest of the dashboard stays usable. */
function SectionFailure({ what, failure, onRetry }: { what: string; failure: Parameters<typeof describeFailure>[0]; onRetry: () => void }) {
  return (
    <InlineAlert
      tone="error"
      title={`We couldn't load ${what}`}
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try Again
        </Button>
      }
    >
      {describeFailure(failure, "load")}
    </InlineAlert>
  );
}

const sectionLoading = (label: string) => (
  <p className="t-body text-ink-muted" role="status" aria-busy="true">
    {label}
  </p>
);

/** WF-024 Active Shipments (BSHP-03 `tab=active`, newest first) with Track All → `/buyer/shipments?tab=active`. */
function ActiveShipments() {
  const { res, reload } = useResource(() => listShipments({ tab: "active", limit: 3 }));
  const total = res.state === "ready" ? (res.data.counts.active ?? res.data.items.length) : 0;
  return (
    <Section
      id="active-shipments"
      title="Active Shipments"
      testId="active-shipments"
      action={
        <Link href="/buyer/shipments?tab=active" className={SECTION_LINK} data-testid="track-all">
          Track All{total > 0 ? ` ${total}` : ""}
        </Link>
      }
    >
      {res.state === "loading" ? (
        sectionLoading("Loading active shipments…")
      ) : res.state === "error" ? (
        <SectionFailure what="your shipments" failure={res.failure} onRetry={() => void reload()} />
      ) : res.data.items.length === 0 ? (
        <p className="t-body flex items-center gap-2 text-ink-muted" data-testid="active-shipments-empty">
          <Truck aria-hidden="true" size={16} />
          No shipments on the way.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {res.data.items.map((sh) => {
            const eta = sh.newEta ?? sh.eta ?? null;
            return (
              <li
                key={sh.id}
                className="flex flex-col gap-1 py-2 first:pt-0"
                data-testid="active-shipment"
                data-shipment-id={sh.id}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={`/buyer/shipments/${encodeURIComponent(sh.id)}`}
                    className={`t-body-strong text-ink underline-offset-2 hover:underline ${TOUCH}`}
                  >
                    <RecordId id={sh.id} />
                  </Link>
                  <ShipmentStatusBadge status={sh.status} />
                </div>
                <div className="t-small flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-ink-muted">
                  <span className="[overflow-wrap:anywhere]">
                    <RecordId id={sh.orderId} />
                    {sh.origin || sh.destination
                      ? ` · ${sh.origin ?? "—"} → ${sh.destination ?? "—"}`
                      : ""}
                  </span>
                  <span>
                    {eta ? (
                      <>
                        ETA <DateText value={dayInstant(eta)} />
                      </>
                    ) : (
                      "No ETA yet"
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/**
 * 04 §7 Recent activity: the orders updated most recently (ORD-05 `sort=updated_desc`), each with its current status
 * and when it last changed. RFQs and inquiries are listed under "Recent RFQs & Inquiries".
 */
function RecentActivity() {
  const { res, reload } = useResource(() => listOrders({ sort: "updated_desc", limit: 5 }));
  return (
    <Section id="recent-activity" title="Recent activity" testId="recent-activity">
      {res.state === "loading" ? (
        sectionLoading("Loading recent activity…")
      ) : res.state === "error" ? (
        <SectionFailure what="recent activity" failure={res.failure} onRetry={() => void reload()} />
      ) : res.data.items.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="recent-activity-empty">
          Order updates appear here.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {res.data.items.map((o) => (
            <li
              key={o.id}
              className="flex flex-col gap-1 py-2 first:pt-0"
              data-testid="activity-item"
              data-order-id={o.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/buyer/orders/${encodeURIComponent(o.id)}`}
                  className={`t-body-strong text-ink underline-offset-2 hover:underline ${TOUCH}`}
                >
                  <RecordId id={o.id} />
                </Link>
                <OrderStatusBadge
                  status={o.status}
                  effectiveStatus={o.effectiveStatus}
                  hasOpenDispute={o.hasOpenDispute}
                />
              </div>
              <span className="t-small text-ink-muted [overflow-wrap:anywhere]">
                {o.supplier.name} · Updated <DateText value={o.updatedAt} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** 04 §7 Quick actions: Post RFQ, Browse categories, Contact support (outline: Post RFQ is orange in the header). */
function QuickActions({ canCreateRfq }: { canCreateRfq: boolean }) {
  const actions = [
    ...(canCreateRfq ? [{ href: "/buyer/rfqs/new", label: "Post RFQ", testId: "quick-post-rfq" }] : []),
    { href: "/#categories", label: "Browse Categories", testId: "quick-categories" },
    { href: "/buyer/support", label: "Contact Support", testId: "quick-support" },
  ];
  return (
    <Section id="quick-actions" title="Quick actions" testId="quick-actions">
      <ul className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <li key={a.href}>
            <Button asChild variant="outline">
              <Link href={a.href} data-testid={a.testId}>
                {a.label}
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** 04 §7 Saved suppliers (SAVE-01 `itemType=supplier`, the newest 4) with View All → the saved suppliers tab. */
function SavedSuppliers() {
  const { res, reload } = useResource(() => listSavedItems({ itemType: "supplier", limit: 4 }));
  const total = res.state === "ready" ? res.data.counts.suppliers : 0;
  return (
    <Section
      id="saved-suppliers"
      title="Saved Suppliers"
      testId="saved-suppliers"
      action={
        total > 0 ? (
          <Link href="/buyer/saved?tab=suppliers" className={SECTION_LINK}>
            View All {total}
          </Link>
        ) : null
      }
    >
      {res.state === "loading" ? (
        sectionLoading("Loading saved suppliers…")
      ) : res.state === "error" ? (
        <SectionFailure what="your saved suppliers" failure={res.failure} onRetry={() => void reload()} />
      ) : res.data.items.every((i) => !i.supplier) ? (
        <p className="t-body text-ink-muted" data-testid="saved-suppliers-empty">
          Suppliers you save appear here.{" "}
          <Link href="/suppliers" className={`text-ink underline underline-offset-2 ${TOUCH}`}>
            Find suppliers
          </Link>
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {res.data.items.flatMap((i) =>
            i.supplier
              ? [
                  <li
                    key={i.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0"
                    data-testid="saved-supplier"
                  >
                    <span className="flex min-w-0 flex-col">
                      <Link
                        href={supplierHref(i.supplier)}
                        className={`t-body-strong text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline ${TOUCH}`}
                      >
                        {i.supplier.name}
                      </Link>
                      <span className="t-small text-ink-muted">
                        {[i.supplier.district, i.supplier.mainCategories[0]?.name].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <VerificationBadge level={i.supplier.verificationLevel} />
                  </li>,
                ]
              : [],
          )}
        </ul>
      )}
    </Section>
  );
}

function Overview({
  data,
  drafts,
  ordersLive,
}: {
  data: Data;
  drafts: number;
  ordersLive: boolean;
}) {
  const k = data.kpis;
  const tile = (label: string, value: number, href: string, testId: string) => {
    const gated = ORDER_PATHS.some((p) => href.startsWith(p)) && !ordersLive;
    return (
      <li data-testid={testId}>
        <KpiTile label={label} value={value} linkComponent={Link} {...(gated ? {} : { href })} />
      </li>
    );
  };
  return (
    <>
      <KpiTileGrid label="Key figures">
        {tile("Active inquiries", k.activeInquiries, "/buyer/inquiries", "kpi-inquiries")}
        {tile("Open RFQs", k.openRfqs, "/buyer/rfqs?tab=open", "kpi-rfqs")}
        {tile("Quotations received", k.quotationsReceived, "/buyer/quotations", "kpi-quotations")}
        {tile("Active orders", k.activeOrders, "/buyer/orders", "kpi-orders")}
        {tile("Shipments in transit", k.shipmentsInTransit, "/buyer/shipments", "kpi-shipments")}
      </KpiTileGrid>
      {data.isNewBuyer && drafts === 0 ? (
        <div data-testid="dashboard-new-buyer">
          <EmptyState
            icon={<LayoutDashboard size={24} />}
            title="Start sourcing"
            description="Send an inquiry or post an RFQ. Your quotations, orders and shipments will show up here."
            action={
              <Button asChild variant="outline">
                <Link href="/search">Browse Products</Link>
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Attention items={data.needsAttention} drafts={drafts} ordersLive={ordersLive} />
          <ActiveOrders orders={data.activeOrders} ordersLive={ordersLive} />
          <RecentRfqsInquiries data={data} />
          {/* WF-024 Active Shipments fills the column beside Recent RFQs & Inquiries (UX-7). */}
          {ordersLive ? <ActiveShipments /> : null}
        </div>
      )}
    </>
  );
}

function Attention({
  items,
  drafts,
  ordersLive,
}: {
  items: Data["needsAttention"];
  drafts: number;
  ordersLive: boolean;
}) {
  const empty = items.length === 0 && drafts === 0;
  return (
    <Section id="attention" title="Needs your attention" testId="needs-attention">
      {empty ? (
        <p className="t-body text-ink-muted" data-testid="attention-empty">
          Nothing needs your attention right now.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {drafts > 0 ? (
            <li className="flex flex-col gap-0.5 py-2 first:pt-0" data-testid="attention-drafts">
              <span className="t-small text-ink-muted">Draft orders</span>
              <MaybeLink
                href="/buyer/orders/new?from=cart"
                ordersLive={ordersLive}
                className="t-body-strong text-ink"
              >
                {drafts === 1
                  ? "1 Draft order in your cart"
                  : `${drafts} Draft orders in your cart`}
              </MaybeLink>
            </li>
          ) : null}
          {items.map((a) => (
            <li
              key={`${a.kind}-${a.entityId}`}
              className="flex flex-col gap-0.5 py-2 first:pt-0"
              data-testid="attention-item"
              data-kind={a.kind}
            >
              <span className="t-small text-ink-muted">{ATTENTION_LABEL[a.kind]}</span>
              <MaybeLink
                href={a.href}
                ordersLive={ordersLive}
                className="t-body-strong text-ink [overflow-wrap:anywhere]"
              >
                {a.title}
              </MaybeLink>
              <span className="t-small text-ink-muted">
                {a.supplierName ? `${a.supplierName}` : null}
                {a.supplierName && a.dueAt ? " · " : null}
                {a.dueAt ? (
                  <>
                    {a.kind === "delivery_to_confirm" ? "Auto-confirms " : "Valid until "}
                    <DateText value={a.dueAt} />
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ActiveOrders({
  orders,
  ordersLive,
}: {
  orders: Data["activeOrders"];
  ordersLive: boolean;
}) {
  return (
    <Section
      id="active-orders"
      title="Active orders"
      testId="active-orders"
      action={
        ordersLive ? (
          <Link href="/buyer/orders" className={SECTION_LINK}>
            All Orders
          </Link>
        ) : null
      }
    >
      {orders.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="active-orders-empty">
          No active orders. Orders appear here once a supplier has them to accept.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {orders.map((o) => (
            <li
              key={o.id}
              className="flex flex-col gap-1 py-2 first:pt-0"
              data-testid="active-order"
              data-order-id={o.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <MaybeLink
                  href={`/buyer/orders/${o.id}`}
                  ordersLive={ordersLive}
                  testId="order-ref"
                >
                  <RecordId id={o.id} />
                </MaybeLink>
                <OrderStatusBadge status={o.status} hasOpenDispute={!!o.hasOpenDispute} />
              </div>
              <div className="t-small flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-ink-muted">
                <span className="[overflow-wrap:anywhere]">{o.supplier.name}</span>
                <span>
                  <Money
                    amountMinor={o.total.amountMinor}
                    currency={o.total.currency}
                    className="text-ink"
                  />
                  {" · "}Step {o.step} of 10
                  {/* UX-10 (T4-43): a Delivered order has arrived; its ETA is no longer an estimate. */}
                  {o.shipmentEta && o.status !== "delivered" ? (
                    <>
                      {" · ETA "}
                      <DateText value={o.shipmentEta} />
                    </>
                  ) : null}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function RecentRfqsInquiries({ data }: { data: Data }) {
  const none = data.recentRfqs.length === 0 && data.recentInquiries.length === 0;
  return (
    <Section
      id="recent-rfqs"
      title="Recent RFQs & Inquiries"
      testId="recent-rfqs-inquiries"
      action={
        <Link href="/buyer/rfqs" className={SECTION_LINK}>
          View All
        </Link>
      }
    >
      {none ? (
        <p className="t-body text-ink-muted">No RFQs or inquiries yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {data.recentRfqs.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0"
              data-testid="recent-rfq"
            >
              <span className="flex min-w-0 flex-col">
                <Link
                  href={`/buyer/rfqs/${r.id}`}
                  className="t-body-strong text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline"
                >
                  {r.title}
                </Link>
                <span className="t-small text-ink-muted">
                  {r.id} · {r.quoteCount} {r.quoteCount === 1 ? "quote" : "quotes"}
                </span>
              </span>
              <StatusBadge domain="rfq" status={r.status} />
            </li>
          ))}
          {data.recentInquiries.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0"
              data-testid="recent-inquiry"
            >
              <span className="flex min-w-0 flex-col">
                <Link
                  href={`/buyer/inquiries/${i.id}`}
                  className="t-body-strong text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline"
                >
                  {i.supplierName ?? i.productName ?? i.id}
                </Link>
                <span className="t-small text-ink-muted">
                  {i.id}
                  {i.productName && i.supplierName ? ` · ${i.productName}` : ""}
                  {i.unread ? " · New reply" : ""}
                </span>
              </span>
              <StatusBadge domain="inquiry" status={i.status} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function SavedProductCard({ p }: { p: ProductCardDto }) {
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
      {...productCardProps(p)}
      headingLevel={3}
      linkComponent={Link}
      primaryAction={inquiry}
      // UX-9 (T4-43): four cards in one region; Post RFQ is the region's one solid orange button (spec 02).
      primaryVariant="outline-brand"
    />
  );
}

function SavedProducts({ currency }: { currency: string | null }) {
  const { res, reload } = useResource(() =>
    listSavedItems({ itemType: "product", limit: 4, currency }),
  );
  const total = res.state === "ready" ? res.data.counts.products : 0;
  return (
    <Section
      id="saved-products"
      title="Saved Products"
      testId="saved-products"
      action={
        total > 0 ? (
          <Link href="/buyer/saved?tab=products" className={SECTION_LINK}>
            View All {total}
          </Link>
        ) : null
      }
    >
      {res.state === "loading" ? (
        <CardGrid kind="products" label="Saved products" loading loadingCount={4} />
      ) : res.state === "error" ? (
        <InlineAlert
          tone="error"
          title="We couldn't load your saved products"
          action={
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              Try Again
            </Button>
          }
        >
          {describeFailure(res.failure, "load")}
        </InlineAlert>
      ) : res.data.items.length === 0 ? (
        <p className="t-body flex items-center gap-2 text-ink-muted" data-testid="saved-empty">
          <Heart aria-hidden="true" size={16} />
          Products you save appear here.{" "}
          <Link href="/search" className="text-ink underline underline-offset-2">
            Browse products
          </Link>
        </p>
      ) : (
        <CardGrid kind="products" label="Saved products">
          {res.data.items
            .filter((i) => i.product)
            .map((i) => (
              <SavedProductCard key={i.id} p={i.product!} />
            ))}
        </CardGrid>
      )}
    </Section>
  );
}

function RecentlyViewed({ currency }: { currency: string | null }) {
  const { res, reload } = useResource(() => listRecentlyViewed({ limit: 5, currency }));
  return (
    <Section
      id="recently-viewed"
      title="Recently Viewed"
      testId="recently-viewed"
      action={
        res.state === "ready" && res.data.items.length > 0 ? (
          <Link href="/buyer/recent" className={SECTION_LINK}>
            View All
          </Link>
        ) : null
      }
    >
      {res.state === "loading" ? (
        <p className="t-body text-ink-muted" aria-busy="true">
          Loading recently viewed products…
        </p>
      ) : res.state === "error" ? (
        <InlineAlert
          tone="error"
          title="We couldn't load your recently viewed products"
          action={
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              Try Again
            </Button>
          }
        >
          {describeFailure(res.failure, "load")}
        </InlineAlert>
      ) : res.data.items.length === 0 ? (
        <p className="t-body flex items-center gap-2 text-ink-muted" data-testid="recent-empty">
          <History aria-hidden="true" size={16} />
          Products you open appear here.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {res.data.items.map((v) => (
            <li
              key={v.productId}
              className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0"
              data-testid="recent-view"
            >
              <span className="flex min-w-0 flex-col">
                <Link
                  href={productHref(v.product)}
                  className="t-body-strong text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline"
                >
                  {v.product.name}
                </Link>
                <span className="t-small text-ink-muted">{v.product.supplier.name}</span>
              </span>
              <span className="t-small text-ink-muted">
                Viewed <DateText value={v.viewedAt} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
