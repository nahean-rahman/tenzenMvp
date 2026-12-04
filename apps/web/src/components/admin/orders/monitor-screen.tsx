"use client";
// WF-068 Order Operations Monitor `/admin/orders` (spec 06 §9; AORD-01, AORD-10, AORD-13; CTO D3). All orders but
// buyers' direct-request Drafts, with exceptions first (the server's `attention` sort). Views (All · Exceptions ·
// Awaiting acceptance · Shipped / In transit · Delivered · On hold), filters (status, signal, flag type, disputed,
// country, value in USD, search), the exception column and age. Only approved signals appear while
// FF_ORDER_EXCEPTION_RULES is off (D3, B-84): manual flags, supplier suspended, disputed, on hold, supplier-reported
// delay, missing tracking, awaiting confirmation. Order totals are shown to every staff role (BR-FIN-12, B-28).
// Flag / Clear flag (admin.orders.intervene: Super Admin, Operations) work from the row; the server checks again.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Search } from "lucide-react";
import { ORDER_STATUSES, type OrderSignal, type OrderStatus } from "@tenzen/shared";
import {
  Button,
  Checkbox,
  Combobox,
  CursorPagination,
  DataTable,
  EmptyState,
  FormField,
  Input,
  OrderStatusBadge,
  ORDER_SIGNALS as SIGNAL_DEFS,
  RecordId,
  Select,
  getStatus,
  useToast,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "../common/ui";
import {
  addFlag,
  clearFlag,
  getOrder,
  listOrders,
  type AdminOrderSummary,
  type OrderFlag,
} from "./api";
import {
  ClearFlagDialog,
  FLAG_TYPE_LABEL,
  FlagOrderDialog,
  LinkTabs,
  MANUAL_FLAG_TYPES,
  Stack,
  SignalChips,
  ageDays,
  moneyText,
  orderHref,
  partyLine,
  signalsFor,
} from "./shared";
import { ORDER_VIEWS, type OrderView } from "./views";

const VIEW_LABEL: Record<OrderView, string> = {
  all: "All Orders",
  exceptions: "Exceptions",
  awaiting: "Awaiting Acceptance",
  in_transit: "Shipped / In Transit",
  delivered: "Delivered",
  on_hold: "On Hold",
};
const VIEW_STATUS: Partial<Record<OrderView, OrderStatus[]>> = {
  awaiting: ["pending_supplier_acceptance"],
  in_transit: ["shipped", "in_transit"],
  delivered: ["delivered"],
  on_hold: ["on_hold"],
};
const SORTS = [
  { value: "attention", label: "Exceptions first" },
  { value: "created_desc", label: "Newest first" },
  { value: "value_desc", label: "Highest value" },
  { value: "deadline_asc", label: "Acceptance deadline" },
] as const;

type Filters = {
  status: string;
  signal: string;
  flagType: string;
  country: string | null;
  valueMin: string;
  valueMax: string;
  disputed: boolean;
};
const NO_FILTERS: Filters = {
  status: "any",
  signal: "any",
  flagType: "any",
  country: null,
  valueMin: "",
  valueMax: "",
  disputed: false,
};

export interface CountryOption {
  value: string;
  label: string;
}

const usdMinor = (v: string) => (/^\d{1,9}$/.test(v.trim()) ? Number(v.trim()) * 100 : undefined);

export function OrderMonitorScreen({
  view,
  canFlag,
  exceptionRules,
  deliveryAlerts,
  countries,
  initialQ,
  initialStatus,
}: {
  view: OrderView;
  /** admin.orders.intervene: Flag / Clear flag. */
  canFlag: boolean;
  /** FF_ORDER_EXCEPTION_RULES (B-84 derived signals). */
  exceptionRules: boolean;
  /** FF_DELIVERY_CONDITION_ALERTS (`delivery_issue`, B-91). */
  deliveryAlerts: boolean;
  countries: readonly CountryOption[];
  initialQ?: string | undefined;
  /** `?status=` from the lifecycle map. */
  initialStatus?: string | undefined;
}) {
  const signals = signalsFor({ exceptionRules, deliveryAlerts });
  const start: Filters = {
    ...NO_FILTERS,
    ...(initialStatus && (ORDER_STATUSES as readonly string[]).includes(initialStatus)
      ? { status: initialStatus }
      : {}),
  };
  const [draft, setDraft] = useState<Filters>(start);
  const [applied, setApplied] = useState<Filters>(start);
  const [draftQ, setDraftQ] = useState(initialQ ?? "");
  const [q, setQ] = useState(initialQ ?? "");
  const [sort, setSort] = useState<string>("attention");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const resetPage = () => setCursors([undefined]);
  const router = useRouter();
  const toast = useToast();
  const [flagging, setFlagging] = useState<string | null>(null);
  const [clearing, setClearing] = useState<string | null>(null);

  const a = applied;
  const status: OrderStatus[] | undefined =
    a.status !== "any" ? [a.status as OrderStatus] : VIEW_STATUS[view];
  const signal: OrderSignal[] | undefined =
    a.signal !== "any" ? [a.signal as OrderSignal] : view === "exceptions" ? signals : undefined;
  const { res, reload } = useResource(
    () =>
      listOrders({
        ...(status ? { status } : {}),
        ...(signal ? { signal } : {}),
        ...(a.flagType !== "any"
          ? { flagType: a.flagType as (typeof MANUAL_FLAG_TYPES)[number] }
          : {}),
        ...(a.disputed ? { disputed: true } : {}),
        ...(a.country ? { country: a.country } : {}),
        ...(usdMinor(a.valueMin) !== undefined ? { valueMinUsd: usdMinor(a.valueMin)! } : {}),
        ...(usdMinor(a.valueMax) !== undefined ? { valueMaxUsd: usdMinor(a.valueMax)! } : {}),
        sort: sort as "attention",
        ...(q ? { q } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      }),
    [view, applied, q, sort, cursor],
  );

  const filtered = q !== "" || JSON.stringify(applied) !== JSON.stringify(NO_FILTERS);
  const urlFor = (v: OrderView, nextQ = q) => {
    const p = new URLSearchParams();
    if (v !== "all") p.set("tab", v);
    if (nextQ) p.set("q", nextQ);
    const s = p.toString();
    return `/admin/orders${s ? `?${s}` : ""}`;
  };
  const clear = () => {
    setDraft(NO_FILTERS);
    setApplied(NO_FILTERS);
    setDraftQ("");
    setQ("");
    resetPage();
    router.replace(urlFor(view, ""), { scroll: false });
  };

  const columns: Column<AdminOrderSummary>[] = [
    {
      id: "order",
      header: "Order",
      hideable: false,
      mobile: "title",
      cell: (r) => (
        <Stack
          title={
            <Link
              href={orderHref(r.id)}
              className="text-ink underline-offset-2 hover:underline"
              data-testid={`order-link-${r.id}`}
            >
              <RecordId id={r.id} />
            </Link>
          }
          sub={
            <>
              {r.firstItemName
                ? `${r.firstItemName}${r.itemCount > 1 ? ` + ${r.itemCount - 1} more` : ""}`
                : null}
              {/* UX-2: while the parties column is hidden (narrow table), the parties sit under the order. */}
              <span className="hidden @min-[52rem]:block @5xl:hidden">
                {r.buyer.companyName} → {r.supplier.name}
              </span>
            </>
          }
        />
      ),
    },
    {
      id: "parties",
      header: "Buyer → Supplier",
      showFrom: "5xl",
      mobile: "field",
      cell: (r) => (
        <Stack
          title={`${r.buyer.companyName} → ${r.supplier.name}`}
          sub={partyLine(r.buyer.id, r.buyer.country)}
        />
      ),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (r) => (
        <span className="whitespace-nowrap tabular-nums" data-testid="order-amount">
          {moneyText(r.total)}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (r) => (
        <OrderStatusBadge
          status={r.status}
          effectiveStatus={r.effectiveStatus}
          hasOpenDispute={false}
        />
      ),
    },
    {
      id: "exceptions",
      header: "Exception",
      mobile: "field",
      cell: (r) => <SignalChips signals={r.signals} flagCount={r.openFlagCount} />,
    },
    {
      id: "age",
      header: "Age",
      showFrom: "5xl",
      align: "right",
      cell: (r) => {
        const d = ageDays(r.submittedAt ?? r.createdAt);
        return (
          <span className="whitespace-nowrap tabular-nums">
            {d} d<span className="sr-only"> since the order was placed</span>
          </span>
        );
      },
    },
  ];

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="order-monitor"
    >
      <PageHeader
        title="Order Operations Monitor"
        subtitle="All orders across the marketplace, with exceptions first."
        actions={
          <Button asChild variant="outline">
            <Link href="/admin/orders/lifecycle" data-testid="lifecycle-link">
              Lifecycle Map
            </Link>
          </Button>
        }
      />
      <LinkTabs
        label="Order views"
        testId="order-views"
        current={view}
        items={ORDER_VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v], href: urlFor(v) }))}
      />
      <div className="grid gap-6 @6xl:grid-cols-[260px_minmax(0,1fr)]">
        <form
          aria-label="Order filters"
          className="grid h-fit gap-4 rounded-lg border border-line bg-surface p-4 @2xl:grid-cols-2 @2xl:items-end @4xl:grid-cols-4 @6xl:grid-cols-1 @6xl:items-stretch"
          data-testid="order-filters"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(draft);
            resetPage();
          }}
        >
          <h2 className="t-h3 text-ink @2xl:col-span-2 @4xl:col-span-4 @6xl:col-span-1">Filters</h2>
          <FormField label="Status">
            <Select
              options={[
                { value: "any", label: "Any status" },
                ...ORDER_STATUSES.filter((s) => s !== "draft").map((s) => ({
                  value: s,
                  label: getStatus("order", s).label,
                })),
              ]}
              value={draft.status}
              onValueChange={(v) => setDraft({ ...draft, status: v })}
            />
          </FormField>
          <FormField label="Exception">
            <Select
              options={[
                { value: "any", label: "Any exception" },
                ...signals.map((s) => ({ value: s, label: SIGNAL_DEFS[s].label })),
              ]}
              value={draft.signal}
              onValueChange={(v) => setDraft({ ...draft, signal: v })}
            />
          </FormField>
          <FormField label="Flag type">
            <Select
              options={[
                { value: "any", label: "Any flag" },
                ...MANUAL_FLAG_TYPES.map((t) => ({ value: t, label: FLAG_TYPE_LABEL[t] })),
              ]}
              value={draft.flagType}
              onValueChange={(v) => setDraft({ ...draft, flagType: v })}
            />
          </FormField>
          <FormField label="Country" hint="Buyer or supplier country">
            <Combobox
              options={countries}
              value={draft.country}
              onValueChange={(v) => setDraft({ ...draft, country: v })}
              placeholder="Any country"
            />
          </FormField>
          <FormField label="Min value (USD)">
            <Input
              inputMode="numeric"
              value={draft.valueMin}
              onChange={(e) =>
                setDraft({ ...draft, valueMin: e.target.value.replace(/[^\d]/g, "") })
              }
              prefix="$"
              data-testid="filter-value-min"
            />
          </FormField>
          <FormField label="Max value (USD)">
            <Input
              inputMode="numeric"
              value={draft.valueMax}
              onChange={(e) =>
                setDraft({ ...draft, valueMax: e.target.value.replace(/[^\d]/g, "") })
              }
              prefix="$"
              data-testid="filter-value-max"
            />
          </FormField>
          <Checkbox
            className="@2xl:pb-2.5 @6xl:pb-0"
            label="Disputed only"
            checked={draft.disputed}
            onCheckedChange={(c) => setDraft({ ...draft, disputed: c === true })}
            data-testid="filter-disputed"
          />
          <div className="flex flex-wrap gap-2 @2xl:col-span-2 @4xl:col-span-4 @6xl:col-span-1">
            <Button type="submit" variant="secondary" data-testid="apply-filters">
              Apply Filters
            </Button>
            {filtered ? (
              <Button type="button" variant="ghost" onClick={clear}>
                Clear
              </Button>
            ) : null}
          </div>
        </form>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-end">
            <form
              role="search"
              aria-label="Search orders"
              className="flex min-w-0 flex-1 items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQ(draftQ.trim());
                resetPage();
                router.replace(urlFor(view, draftQ.trim()), { scroll: false });
              }}
            >
              <FormField label="Search" className="min-w-0 flex-1">
                <Input
                  type="search"
                  value={draftQ}
                  onChange={(e) => setDraftQ(e.target.value)}
                  placeholder="ORD ID, buyer or supplier"
                  prefix={<Search aria-hidden="true" size={16} />}
                  data-testid="order-search"
                />
              </FormField>
              <Button type="submit" variant="outline" data-testid="order-search-submit">
                Search
              </Button>
            </form>
            <FormField label="Sort by" className="@2xl:w-56">
              <Select
                options={SORTS}
                value={sort}
                onValueChange={(v) => {
                  setSort(v);
                  resetPage();
                }}
              />
            </FormField>
          </div>

          {res.state === "loading" ? (
            <ListSkeleton label="Loading orders" columns={7} />
          ) : res.state === "error" ? (
            <LoadFailure
              failure={res.failure}
              onRetry={() => void reload()}
              resource="the order monitor"
              next="/admin/orders"
            />
          ) : (
            <>
              <DataTable<AdminOrderSummary>
                // UX-2 (M5): the table shows from 52rem (about 1150 px beside the console sidebar); below 5xl the parties
                // move under the order and Age is hidden, so it fits without scrolling sideways. UX-4: the status sits
                // under the title on cards.
                tableFrom="52rem"
                mobileStatus="below"
                label="Orders"
                columns={columns}
                rows={res.data.items}
                getRowId={(r) => r.id}
                getRowLabel={(r) => r.id}
                columnToggle={false}
                mobileFieldLimit={3}
                maxHeightClass="max-h-none"
                rowActions={(r) => (
                  <span className="flex flex-wrap gap-2">
                    <Button asChild variant="outline" size="sm">
                      <Link
                        href={orderHref(r.id)}
                        aria-label={`Open ${r.id}`}
                        data-testid={`open-${r.id}`}
                      >
                        Open
                      </Link>
                    </Button>
                    {canFlag ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setFlagging(r.id)}
                        aria-label={`Flag ${r.id}`}
                        data-testid={`flag-${r.id}`}
                      >
                        Flag
                      </Button>
                    ) : null}
                    {canFlag && r.openFlagCount > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setClearing(r.id)}
                        aria-label={`Clear Flag on ${r.id}`}
                        data-testid={`clear-flag-${r.id}`}
                      >
                        Clear Flag
                      </Button>
                    ) : null}
                  </span>
                )}
                empty={
                  filtered || view !== "all" ? (
                    <EmptyState
                      title="No orders match this view"
                      description={
                        view === "exceptions"
                          ? "No order has an open exception right now."
                          : "Try another view or status, or clear the filters."
                      }
                      action={
                        filtered ? (
                          <Button variant="outline" onClick={clear} data-testid="clear-filters">
                            Clear Filters
                          </Button>
                        ) : undefined
                      }
                    />
                  ) : (
                    <EmptyState
                      title="No orders yet"
                      description="Orders appear here as soon as buyers place them with suppliers."
                    />
                  )
                }
              />
              {cursors.length > 1 || res.data.nextCursor ? (
                <CursorPagination
                  hasPrev={cursors.length > 1}
                  hasNext={!!res.data.nextCursor}
                  onPrev={() => setCursors((c) => c.slice(0, -1))}
                  onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
                  summary={`Page ${cursors.length}`}
                />
              ) : null}
            </>
          )}
        </div>
      </div>
      {canFlag && flagging ? (
        <FlagOrderDialog
          open
          onOpenChange={(o) => !o && setFlagging(null)}
          orderId={flagging}
          onConfirm={async (type, note) => {
            const r = await addFlag(flagging, { type, note });
            if (!r.ok) return r;
            toast.toast({
              tone: "success",
              title: `${flagging} flagged`,
              description: FLAG_TYPE_LABEL[type],
            });
            setFlagging(null);
            void reload({ quiet: true });
            return null;
          }}
        />
      ) : null}
      {canFlag && clearing ? (
        <ListClearFlag
          orderId={clearing}
          onClose={() => setClearing(null)}
          onCleared={() => {
            toast.toast({ tone: "success", title: "Flag cleared", description: clearing });
            setClearing(null);
            void reload({ quiet: true });
          }}
        />
      ) : null}
    </div>
  );
}

/** Clear flag from the monitor: loads the order's open flags (AORD-02) and clears the chosen one (AORD-13). */
function ListClearFlag({
  orderId,
  onClose,
  onCleared,
}: {
  orderId: string;
  onClose: () => void;
  onCleared: () => void;
}) {
  const { res } = useResource(() => getOrder(orderId), [orderId]);
  const open: OrderFlag[] =
    res.state === "ready"
      ? res.data.flags.filter((f) => f.status === "open" && f.source === "staff")
      : [];
  const [chosen, setChosen] = useState("");
  const flagId = chosen || (open.length === 1 ? open[0]!.id : "");
  return (
    <ClearFlagDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Clear a flag on ${orderId}?`}
      canConfirm={!!flagId}
      onConfirm={async (note) => {
        const r = await clearFlag(orderId, flagId, note ? { note } : {});
        if (!r.ok) return r;
        onCleared();
        return null;
      }}
    >
      {res.state === "loading" ? (
        <p className="t-body text-ink-muted" role="status">
          Loading the open flags…
        </p>
      ) : res.state === "error" ? (
        <p role="alert" className="t-body text-error-strong">
          We couldn&apos;t load the flags of this order. Close and try again.
        </p>
      ) : open.length === 0 ? (
        <p className="t-body text-ink-muted">This order has no open flags.</p>
      ) : (
        <FormField label="Flag" required>
          <Select
            options={open.map((f) => ({
              value: f.id,
              label: `${FLAG_TYPE_LABEL[f.type]}${f.note ? ` — ${f.note.slice(0, 60)}` : ""}`,
            }))}
            value={flagId}
            placeholder="Choose the flag"
            onValueChange={setChosen}
          />
        </FormField>
      )}
    </ClearFlagDialog>
  );
}
