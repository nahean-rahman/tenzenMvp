"use client";
// WF-071 clearance queue (PAY-04; 06 §11 "Clear payment" and "Hold clearance"; BR-PAY-04/05, ADR-011 item 2): payments
// pending clearance with their eligibility ("Eligible", "Eligible on 27 Nov 2026", "Held: dispute", "On hold"). Views
// All · Eligible · Upcoming · Blocked with the server's counts. Row actions Clear / Put On Hold (reason) / Release Hold /
// Record Payment Receipt for `admin.finance.clear`; "Details" opens the PAY-09 drawer. The server re-checks the
// clearance predicate, the dispute hold and the keys on every action.
import { useState } from "react";
import { Search } from "lucide-react";
import {
  Button,
  ClearanceEligibility,
  CursorPagination,
  DataTable,
  EmptyState,
  FormField,
  Input,
  PaymentStatusBadge,
  RecordId,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, useResource } from "@/components/admin/common/ui";
import { LinkTabs } from "@/components/admin/orders/shared";
import { listClearanceQueue, type AdminPayment, type ClearanceView } from "../api";
import { CLEARANCE_VIEWS, paymentActions } from "../format";
import { Amount, Stack, TextLink } from "../ui";
import { PaymentActionDialog, type PaymentAction } from "./payment-actions";
import { PaymentDrawer, type FinanceCaps } from "./payment-drawer";

const VIEW_LABEL: Record<ClearanceView, string> = {
  all: "All",
  eligible: "Eligible",
  upcoming: "Upcoming",
  blocked: "Blocked",
};
const VIEW_EMPTY: Record<ClearanceView, string> = {
  all: "No payment is waiting for clearance. Payments appear here after the buyer confirms delivery.",
  eligible: "No payment is eligible to clear right now.",
  upcoming: "No payment becomes eligible in the coming days.",
  blocked: "No payment is held by a dispute or a Finance hold.",
};

export function ClearanceQueue({
  view,
  caps,
  platformFee,
  hrefFor,
  onChanged,
}: {
  view: ClearanceView;
  caps: FinanceCaps;
  platformFee: boolean;
  /** URL of a view (keeps the page's other params). */
  hrefFor: (v: ClearanceView) => string;
  /** A payment action succeeded (the page refreshes its other panels). */
  onChanged?: () => void;
}) {
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [drawer, setDrawer] = useState<string | null>(null);
  const [act, setAct] = useState<{ action: PaymentAction; payment: AdminPayment } | null>(null);
  const { res, reload } = useResource(
    () =>
      listClearanceQueue({
        view,
        ...(q ? { q } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      }),
    [view, q, cursor],
  );
  const changed = () => {
    void reload({ quiet: true });
    onChanged?.();
  };
  const counts = res.state === "ready" ? res.data.counts : null;

  const columns: Column<AdminPayment>[] = [
    {
      id: "order",
      header: "Order",
      hideable: false,
      mobile: "title",
      cell: (p) => (
        <Stack
          title={
            <TextLink href={`/admin/orders/${encodeURIComponent(p.order.id)}`}>
              <RecordId id={p.order.id} />
            </TextLink>
          }
          sub={p.order.buyer.name}
        />
      ),
    },
    {
      id: "supplier",
      header: "Supplier",
      mobile: "field",
      cell: (p) => <Stack title={p.order.supplier.name} sub={p.order.supplier.id} />,
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (p) => <Amount value={p.amount} masked={p.masked} align="end" />,
    },
    {
      id: "clearance",
      header: "Clearance",
      mobile: "field",
      cell: (p) => <ClearanceEligibility {...p.clearance} />,
    },
    {
      id: "receipt",
      header: "Receipt",
      cell: (p) => (
        <span className="t-small text-ink-muted">
          {p.receiptRecorded ? "Recorded" : "Not recorded"}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (p) => <PaymentStatusBadge status={p.status} />,
    },
  ];

  return (
    <section
      aria-labelledby="clearance-heading"
      className="flex flex-col gap-4"
      data-testid="clearance-queue"
    >
      <div className="flex flex-col gap-1">
        <h2 id="clearance-heading" className="t-h2 text-ink">
          Clearance queue
        </h2>
        <p className="t-body text-ink-muted">
          A payment becomes eligible 3 days after the buyer confirms delivery. An open dispute holds
          clearance.
        </p>
      </div>
      <LinkTabs
        label="Clearance views"
        testId="clearance-views"
        current={view}
        items={CLEARANCE_VIEWS.map((v) => ({
          value: v,
          label: (
            <>
              {VIEW_LABEL[v]}
              {counts && v !== "all" ? (
                <span className="t-small text-ink-muted tabular-nums">({counts[v]})</span>
              ) : null}
            </>
          ),
          href: hrefFor(v),
        }))}
      />
      <form
        role="search"
        aria-label="Search the clearance queue"
        className="flex min-w-0 items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draftQ.trim());
          setCursors([undefined]);
        }}
      >
        <FormField label="Search" className="min-w-0 flex-1">
          <Input
            type="search"
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="ORD ID, buyer or supplier"
            prefix={<Search aria-hidden="true" size={16} />}
            data-testid="clearance-search"
          />
        </FormField>
        <Button type="submit" variant="outline" data-testid="clearance-search-submit">
          Search
        </Button>
      </form>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading the clearance queue" columns={6} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the clearance queue"
          next="/admin/finance?tab=operations"
        />
      ) : (
        <>
          <DataTable<AdminPayment>
            tableFrom="5xl"
            mobileStatus="below"
            label="Payments pending clearance"
            columns={columns}
            rows={res.data.items}
            getRowId={(p) => p.id}
            getRowLabel={(p) => p.order.id}
            columnToggle={false}
            mobileFieldLimit={3}
            maxHeightClass="max-h-none"
            rowActions={(p) => {
              const a = paymentActions(p, caps.clear);
              const id = p.order.id;
              return (
                <span className="flex flex-wrap gap-2">
                  {a.clear ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setAct({ action: "clear", payment: p })}
                      aria-label={`Clear the payment for ${id}`}
                      data-testid={`clear-${id}`}
                    >
                      Clear
                    </Button>
                  ) : null}
                  {a.hold ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setAct({ action: "hold", payment: p })}
                      aria-label={`Put the payment for ${id} on hold`}
                      data-testid={`hold-${id}`}
                    >
                      Hold
                    </Button>
                  ) : null}
                  {a.release ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setAct({ action: "release", payment: p })}
                      aria-label={`Release the hold on ${id}`}
                      data-testid={`release-${id}`}
                    >
                      Release
                    </Button>
                  ) : null}
                  {a.recordReceipt ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setAct({ action: "record_receipt", payment: p })}
                      aria-label={`Record the payment receipt for ${id}`}
                      data-testid={`receipt-${id}`}
                    >
                      Record Receipt
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDrawer(p.id)}
                    aria-label={`Payment details for ${id}`}
                    data-testid={`details-${id}`}
                  >
                    Details
                  </Button>
                </span>
              );
            }}
            empty={
              <EmptyState
                title={q ? "No payments match your search" : "Nothing in this view"}
                description={q ? "Try another order ID, buyer or supplier." : VIEW_EMPTY[view]}
              />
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
      {act ? (
        <PaymentActionDialog
          action={act.action}
          payment={act.payment}
          onClose={() => setAct(null)}
          onDone={() => {
            setAct(null);
            changed();
          }}
        />
      ) : null}
      {drawer ? (
        <PaymentDrawer
          paymentId={drawer}
          caps={caps}
          platformFee={platformFee}
          onClose={() => setDrawer(null)}
          onChanged={changed}
        />
      ) : null}
    </section>
  );
}
