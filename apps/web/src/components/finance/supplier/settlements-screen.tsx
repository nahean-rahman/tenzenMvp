"use client";
// Supplier settlement history (SFIN-03; WF-053 settlements, 03 §D) and WF-054 Payment History `/supplier/finance/payouts`
// (SFIN-02 + SFIN-03). WF-054 is tracking-only (D-03): no payout request form and no "Available balance"; Tenzen
// Finance records settlements of cleared payments and pays them out to the bank on file.
import { useState } from "react";
import type { SettlementStatus } from "@tenzen/shared";
import {
  CursorPagination,
  EmptyState,
  FormField,
  InlineAlert,
  LoadingRegion,
  Select,
  SkeletonTable,
} from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import { listSupplierPayments, listSupplierSettlements } from "../api";
import { PortalLoadFailure, SUPPLIER_FINANCE_RESTRICTED } from "../ui";
import {
  SupplierFinanceNav,
  SupplierPaymentsTable,
  SupplierSettlementsTable,
  type SupplierFinanceSection,
} from "./parts";

const STATUS_OPTIONS = [
  { value: "any", label: "Any status" },
  { value: "scheduled", label: "Scheduled" },
  { value: "processing", label: "Processing" },
  { value: "paid", label: "Paid" },
  { value: "failed", label: "Failed" },
];

function Header({
  title,
  subtitle,
  current,
}: {
  title: string;
  subtitle: string;
  current: SupplierFinanceSection;
}) {
  return (
    <>
      <div className="min-w-0">
        <h1 className="t-h1 text-ink">{title}</h1>
        <p className="t-body-lg mt-1 text-ink-muted">{subtitle}</p>
      </div>
      <SupplierFinanceNav current={current} />
    </>
  );
}

function SettlementHistory({
  platformFee,
  headingLevel,
  next,
}: {
  platformFee: boolean;
  headingLevel: 1 | 2;
  next: string;
}) {
  const [status, setStatus] = useState("any");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const { res, reload } = useResource(
    () =>
      listSupplierSettlements({
        ...(status !== "any" ? { status: [status as SettlementStatus] } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 20,
      }),
    [status, cursor],
  );
  return (
    <section
      aria-label="Settlement history"
      className="flex flex-col gap-4"
      data-testid="supplier-settlements"
    >
      <FormField label="Status" className="md:w-56">
        <Select
          options={STATUS_OPTIONS}
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setCursors([undefined]);
          }}
        />
      </FormField>
      {res.state === "loading" ? (
        <LoadingRegion label="Loading settlements">
          <div data-testid="page-loading">
            <SkeletonTable rows={5} columns={6} />
          </div>
        </LoadingRegion>
      ) : res.state === "error" ? (
        <PortalLoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="Finance"
          next={next}
          restricted={SUPPLIER_FINANCE_RESTRICTED}
          headingLevel={headingLevel}
        />
      ) : (
        <>
          <SupplierSettlementsTable
            rows={res.data.items}
            platformFee={platformFee}
            empty={
              <EmptyState
                title={status === "any" ? "No settlements yet" : "No settlements with this status"}
                description={
                  status === "any"
                    ? "Finance records a settlement once your payments are cleared, then pays it out to your bank."
                    : "Choose another status."
                }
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
    </section>
  );
}

/** `/supplier/finance/settlements` (SFIN-03). */
export function SupplierSettlementsScreen({ platformFee }: { platformFee: boolean }) {
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="supplier-settlements-screen"
    >
      <Header
        title="Settlements"
        subtitle="Settlements Tenzen Finance recorded for your cleared payments."
        current="settlements"
      />
      <SettlementHistory
        platformFee={platformFee}
        headingLevel={2}
        next="/supplier/finance/settlements"
      />
    </div>
  );
}

/** WF-054 `/supplier/finance/payouts`: payment history (tracking only, D-03). */
export function SupplierPayoutsScreen({ platformFee }: { platformFee: boolean }) {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const payments = useResource(
    () =>
      listSupplierPayments({
        status: ["cleared", "settled", "refunded", "partially_refunded"],
        ...(cursor ? { cursor } : {}),
        limit: 20,
      }),
    [cursor],
  );
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="supplier-payouts"
    >
      <Header
        title="Payment History"
        subtitle="Settlements paid to your bank and the order payments they cover."
        current="payouts"
      />
      <InlineAlert tone="info" title="No payout requests needed">
        Buyers pay you directly. Tenzen Finance records a settlement for your cleared payments and
        sends you a notice when it is paid; there is nothing to request.
      </InlineAlert>
      <h2 className="t-h2 text-ink">Settlements</h2>
      <SettlementHistory
        platformFee={platformFee}
        headingLevel={2}
        next="/supplier/finance/payouts"
      />
      <section
        aria-labelledby="cleared-heading"
        className="flex flex-col gap-4"
        data-testid="supplier-payment-history"
      >
        <h2 id="cleared-heading" className="t-h2 text-ink">
          Cleared and settled payments
        </h2>
        {payments.res.state === "loading" ? (
          <LoadingRegion label="Loading payment history">
            <SkeletonTable rows={5} columns={5} />
          </LoadingRegion>
        ) : payments.res.state === "error" ? (
          <PortalLoadFailure
            failure={payments.res.failure}
            onRetry={() => void payments.reload()}
            resource="your payment history"
            next="/supplier/finance/payouts"
            restricted={SUPPLIER_FINANCE_RESTRICTED}
          />
        ) : (
          <>
            <SupplierPaymentsTable
              rows={payments.res.data.items}
              empty={
                <EmptyState
                  title="No cleared payments yet"
                  description="Payments appear here once Tenzen Finance clears them."
                />
              }
            />
            {cursors.length > 1 || payments.res.data.nextCursor ? (
              <CursorPagination
                hasPrev={cursors.length > 1}
                hasNext={!!payments.res.data.nextCursor}
                onPrev={() => setCursors((c) => c.slice(0, -1))}
                onNext={() =>
                  setCursors((c) => [
                    ...c,
                    payments.res.state === "ready"
                      ? (payments.res.data.nextCursor ?? undefined)
                      : undefined,
                  ])
                }
                summary={`Page ${cursors.length}`}
              />
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
