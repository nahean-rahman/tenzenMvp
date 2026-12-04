"use client";
// Supplier settlement `/supplier/finance/settlements/:id` (SFIN-04; WF-053 "View settlement"; WF-050 links here). The
// supplier view: status, period, gross / net (fees only with FF_PLATFORM_FEE, B-17), the bank account's last 4
// (BR-FIN-14), payout reference and date, and the orders in the batch. No approver identities, no internal notes, no USD
// conversion (contract SupplierSettlement). Amounts may be masked during a view-as session.
import {
  Breadcrumbs,
  Card,
  DataTable,
  DateText,
  InlineAlert,
  RecordId,
  SettlementStatusBadge,
  type Column,
} from "@tenzen/ui";
import { DetailSkeleton, useResource } from "@/components/admin/common/ui";
import { getSupplierSettlement, type SupplierSettlementView } from "../api";
import { bankText, periodText } from "../format";
import { Amount, Field, PortalLoadFailure, SUPPLIER_FINANCE_RESTRICTED, TextLink } from "../ui";

type Item = SupplierSettlementView["items"][number];

const STATUS_TEXT: Record<string, string> = {
  scheduled: "Finance has recorded this settlement and will approve it for payout.",
  processing: "The payout is being sent to your bank.",
  paid: "The payout was sent to your bank.",
  failed:
    "The payout didn't go through. Tenzen Finance will retry it; check your bank details in your company profile.",
};

export function SupplierSettlementDetail({
  settlementId,
  platformFee,
}: {
  settlementId: string;
  platformFee: boolean;
}) {
  const { res, reload } = useResource(() => getSupplierSettlement(settlementId), [settlementId]);
  const crumbs = (
    <Breadcrumbs
      items={[
        { label: "Finance", href: "/supplier/finance" },
        { label: "Settlements", href: "/supplier/finance/settlements" },
        { label: settlementId },
      ]}
    />
  );
  const wrap = "mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6";
  if (res.state === "loading")
    return (
      <div className={wrap}>
        {crumbs}
        <DetailSkeleton label="Loading the settlement" />
      </div>
    );
  if (res.state === "error")
    return (
      <div className={wrap}>
        {crumbs}
        {res.failure.status === 404 ? (
          <div data-testid="not-found">
            <InlineAlert tone="warning" title="We couldn't find this settlement">
              It may belong to another company, or the link is out of date.{" "}
              <TextLink href="/supplier/finance/settlements">Back to Settlements</TextLink>
            </InlineAlert>
          </div>
        ) : (
          <PortalLoadFailure
            failure={res.failure}
            onRetry={() => void reload()}
            resource="this settlement"
            next={`/supplier/finance/settlements/${encodeURIComponent(settlementId)}`}
            restricted={SUPPLIER_FINANCE_RESTRICTED}
            headingLevel={1}
          />
        )}
      </div>
    );
  const s = res.data;
  const masked = !!s.masked;
  const columns: Column<Item>[] = [
    {
      id: "order",
      header: "Order",
      hideable: false,
      mobile: "title",
      cell: (i) => (
        <TextLink href={`/supplier/orders/${encodeURIComponent(i.orderId)}`}>
          <RecordId id={i.orderId} />
        </TextLink>
      ),
    },
    { id: "buyer", header: "Buyer", mobile: "field", cell: (i) => i.buyerName ?? "—" },
    {
      id: "gross",
      header: "Gross",
      align: "right",
      mobile: "field",
      cell: (i) => <Amount value={i.gross} masked={masked} align="end" />,
    },
    ...(platformFee
      ? [
          {
            id: "fee",
            header: "Fee",
            align: "right" as const,
            cell: (i: Item) => <Amount value={i.fee ?? null} masked={masked} align="end" />,
          },
        ]
      : []),
    {
      id: "net",
      header: "Net",
      align: "right",
      mobile: "field",
      cell: (i) => <Amount value={i.net} masked={masked} align="end" />,
    },
  ];
  return (
    <div className={wrap} data-testid="supplier-settlement-detail">
      {crumbs}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="t-h1 text-ink">
          <RecordId id={s.id} className="t-h1" />
        </h1>
        <SettlementStatusBadge status={s.status} />
      </div>
      <p className="t-body-lg text-ink-muted">{STATUS_TEXT[s.status] ?? ""}</p>
      {masked ? (
        <InlineAlert tone="warning" title="Amounts are hidden">
          Finance amounts are hidden during a Tenzen staff view-as session.
        </InlineAlert>
      ) : null}
      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="sup-stl-items" className="flex min-w-0 flex-col gap-3">
          <h2 id="sup-stl-items" className="t-h3 text-ink">
            Orders in this settlement
          </h2>
          <DataTable<Item>
            tableFrom="3xl"
            label="Orders in this settlement"
            columns={columns}
            rows={s.items}
            getRowId={(i) => i.orderId}
            getRowLabel={(i) => i.orderId}
            columnToggle={false}
            maxHeightClass="max-h-none"
            empty={<p className="t-body text-ink-muted">No orders.</p>}
          />
        </section>
        <Card className="flex min-w-0 flex-col gap-4">
          <h2 className="t-h3 text-ink">Summary</h2>
          <dl className="flex flex-col gap-3">
            <Field label="Period">{periodText(s.periodStart, s.periodEnd)}</Field>
            <Field label="Gross" testId="supplier-settlement-gross">
              <Amount value={s.gross} masked={masked} />
            </Field>
            {platformFee ? (
              <Field label="Fees">
                <Amount value={s.fees} masked={masked} />
              </Field>
            ) : null}
            <Field label="Net payout" testId="supplier-settlement-net">
              <Amount value={s.net} masked={masked} />
            </Field>
            <Field label="Bank account">{bankText(s.bankLast4)}</Field>
            <Field label="Payout reference">{s.payoutReference ?? "—"}</Field>
            <Field label="Paid on">{s.paidAt ? <DateText value={s.paidAt} /> : "—"}</Field>
            {s.failedAt ? (
              <Field label="Failed on">
                <DateText value={s.failedAt} />
              </Field>
            ) : null}
          </dl>
        </Card>
      </div>
    </div>
  );
}
