"use client";
// `/admin/finance/exceptions` (03 §E; STL-09): payments on hold, refunded or partially refunded, cancelled orders with a
// payment awaiting, failed settlements and settlements awaiting a second approval, oldest first as the API returns them.
// Filter by kind (with the server's counts). A payment row opens the PAY-09 drawer with its actions; a settlement row
// links to its record.
import Link from "next/link";
import { useState } from "react";
import { FINANCE_EXCEPTION_KIND_VALUES, type FinanceException } from "@tenzen/shared";
import {
  Badge,
  Button,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  RecordId,
  Select,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { listExceptions, type FinanceExceptionKind } from "../api";
import { exceptionKindLabel } from "../format";
import { Amount, FinanceNav, Stack, TextLink } from "../ui";
import { PaymentDrawer, type FinanceCaps } from "./payment-drawer";
import { settlementHref } from "./settlement-table";

const KIND_TONE: Record<string, "error" | "warning" | "info" | "neutral"> = {
  payment_on_hold: "warning",
  payment_refunded: "neutral",
  payment_partially_refunded: "neutral",
  cancelled_order_payment: "warning",
  settlement_failed: "error",
  settlement_awaiting_second_approval: "info",
};

const rowId = (e: FinanceException) => `${e.kind}:${e.payment?.id ?? e.settlement?.id ?? e.since}`;

export function FinanceExceptionsScreen({
  caps,
  platformFee,
  showCurrency,
  initialKind,
}: {
  caps: FinanceCaps;
  platformFee: boolean;
  showCurrency: boolean;
  initialKind?: string | undefined;
}) {
  const [kind, setKind] = useState<string>(
    initialKind && (FINANCE_EXCEPTION_KIND_VALUES as readonly string[]).includes(initialKind)
      ? initialKind
      : "any",
  );
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [drawer, setDrawer] = useState<string | null>(null);
  const { res, reload } = useResource(
    () =>
      listExceptions({
        ...(kind !== "any" ? { kind: [kind as FinanceExceptionKind] } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      }),
    [kind, cursor],
  );
  const counts = res.state === "ready" ? res.data.counts : null;

  const columns: Column<FinanceException>[] = [
    {
      id: "kind",
      header: "Exception",
      hideable: false,
      mobile: "title",
      cell: (e) => (
        <Stack
          title={
            <Badge tone={KIND_TONE[e.kind] ?? "neutral"} dot>
              {exceptionKindLabel(e.kind)}
            </Badge>
          }
          sub={
            <>
              Since <DateText value={e.since} />
            </>
          }
        />
      ),
    },
    {
      id: "record",
      header: "Record",
      mobile: "field",
      cell: (e) =>
        e.settlement ? (
          <TextLink href={settlementHref(e.settlement.id)}>
            <RecordId id={e.settlement.id} />
          </TextLink>
        ) : e.payment ? (
          <TextLink href={`/admin/orders/${encodeURIComponent(e.payment.order.id)}`}>
            <RecordId id={e.payment.order.id} />
          </TextLink>
        ) : (
          "—"
        ),
    },
    {
      id: "supplier",
      header: "Supplier",
      mobile: "field",
      cell: (e) => e.settlement?.supplier.name ?? e.payment?.order.supplier.name ?? "—",
    },
    {
      id: "detail",
      header: "Detail",
      cell: (e) => (
        <span className="t-small break-words text-ink-muted">
          {e.settlement?.failedReason ??
            e.payment?.hold?.reason ??
            (e.payment?.refundDisputeId ? `After ${e.payment.refundDisputeId}` : "—")}
        </span>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (e) =>
        e.settlement ? (
          <Amount value={e.settlement.net} masked={e.settlement.masked} align="end" />
        ) : (
          <Amount value={e.payment?.amount} masked={e.payment?.masked} align="end" />
        ),
    },
  ];

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="finance-exceptions"
    >
      <PageHeader
        title="Finance Exceptions"
        subtitle="Held and refunded payments, cancelled orders with a payment, failed payouts and pending second approvals."
      />
      <FinanceNav current="exceptions" showCurrency={showCurrency} />
      <FormField label="Exception type" className="@3xl:w-80">
        <Select
          options={[
            { value: "any", label: "All exceptions" },
            ...FINANCE_EXCEPTION_KIND_VALUES.map((k) => ({
              value: k,
              label: `${exceptionKindLabel(k)}${counts && counts[k] !== undefined ? ` (${counts[k]})` : ""}`,
            })),
          ]}
          value={kind}
          onValueChange={(v) => {
            setKind(v);
            setCursors([undefined]);
          }}
        />
      </FormField>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading finance exceptions" columns={5} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the finance exceptions"
          next="/admin/finance/exceptions"
        />
      ) : (
        <>
          <DataTable<FinanceException>
            tableFrom="4xl"
            label="Finance exceptions"
            columns={columns}
            rows={res.data.items}
            getRowId={rowId}
            getRowLabel={(e) =>
              `${exceptionKindLabel(e.kind)} ${e.settlement?.id ?? e.payment?.order.id ?? ""}`
            }
            columnToggle={false}
            mobileFieldLimit={3}
            maxHeightClass="max-h-none"
            rowActions={(e) =>
              e.settlement ? (
                <Button asChild variant="outline" size="sm">
                  <Link
                    href={settlementHref(e.settlement.id)}
                    aria-label={`Review ${e.settlement.id}`}
                  >
                    Review
                  </Link>
                </Button>
              ) : e.payment ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDrawer(e.payment!.id)}
                  aria-label={`Payment details for ${e.payment.order.id}`}
                  data-testid={`exception-details-${e.payment.order.id}`}
                >
                  Details
                </Button>
              ) : null
            }
            empty={
              <EmptyState
                title={kind === "any" ? "No finance exceptions" : "None of this type"}
                description={
                  kind === "any"
                    ? "Nothing is on hold, refunded, failed or waiting for a second approval."
                    : "Choose another exception type."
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
      {drawer ? (
        <PaymentDrawer
          paymentId={drawer}
          caps={caps}
          platformFee={platformFee}
          onClose={() => setDrawer(null)}
          onChanged={() => void reload({ quiet: true })}
        />
      ) : null}
    </div>
  );
}
