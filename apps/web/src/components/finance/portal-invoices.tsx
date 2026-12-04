"use client";
// Invoice list of the buyer (WF-028 `/buyer/invoices`, INV-05 / INV-06) and the supplier (`/supplier/finance/invoices`,
// INV-07 / INV-08; 05 §12): the invoice records Finance keeps for the company's orders, with the uploaded PDF. Status:
// the BR-FIN-23 invoice status only while FF_INVOICE_STATUS is on (B-98), else the order's payment status. Filters: type
// and search (invoice number, order ID).
import { useState } from "react";
import { Search } from "lucide-react";
import {
  Button,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  Input,
  LoadingRegion,
  RecordId,
  Select,
  SkeletonTable,
  type Column,
} from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import {
  buyerInvoicePdfHref,
  listBuyerInvoices,
  listSupplierInvoices,
  supplierInvoicePdfHref,
  type InvoiceSummary,
  type InvoiceType,
} from "./api";
import { INVOICE_TYPE_LABEL, invoiceTypeLabel } from "./format";
import {
  Amount,
  BUYER_FINANCE_RESTRICTED,
  InvoiceStatusCell,
  PortalLoadFailure,
  SUPPLIER_FINANCE_RESTRICTED,
  Stack,
  TextLink,
} from "./ui";

export function PortalInvoiceList({
  portal,
  next,
  headingLevel = 2,
}: {
  portal: "buyer" | "supplier";
  next: string;
  headingLevel?: 1 | 2;
}) {
  const [type, setType] = useState("any");
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const { res, reload } = useResource(() => {
    const query = {
      ...(type !== "any" ? { type: type as InvoiceType } : {}),
      ...(q ? { q } : {}),
      ...(cursor ? { cursor } : {}),
      limit: 20,
    };
    return portal === "buyer" ? listBuyerInvoices(query) : listSupplierInvoices(query);
  }, [portal, type, q, cursor]);
  const pdfHref = portal === "buyer" ? buyerInvoicePdfHref : supplierInvoicePdfHref;
  const orderHref = (id: string) => `/${portal}/orders/${encodeURIComponent(id)}`;
  const filtered = type !== "any" || q !== "";

  const columns: Column<InvoiceSummary>[] = [
    {
      id: "invoice",
      header: "Invoice",
      hideable: false,
      mobile: "title",
      cell: (i) => <Stack title={i.number} sub={`${i.id} · ${invoiceTypeLabel(i.type)}`} />,
    },
    {
      id: "order",
      header: "Order",
      mobile: "field",
      cell: (i) => (
        <TextLink href={orderHref(i.order.id)}>
          <RecordId id={i.order.id} />
        </TextLink>
      ),
    },
    {
      id: "party",
      header: portal === "buyer" ? "Supplier" : "Buyer",
      mobile: "field",
      cell: (i) => (portal === "buyer" ? i.supplier?.name : i.buyer?.name) ?? "—",
    },
    {
      id: "issued",
      header: "Issued",
      cell: (i) => (
        <span className="whitespace-nowrap">
          <DateText value={i.issuedAt} />
        </span>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (i) => <Amount value={i.amount} masked={i.masked} align="end" />,
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (i) => <InvoiceStatusCell inv={i} />,
    },
  ];

  return (
    <section
      aria-label="Invoices"
      className="flex flex-col gap-4"
      data-testid={`${portal}-invoices`}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <FormField label="Type" className="md:w-56">
          <Select
            options={[
              { value: "any", label: "Any type" },
              { value: "proforma", label: INVOICE_TYPE_LABEL.proforma! },
              { value: "commercial", label: INVOICE_TYPE_LABEL.commercial! },
            ]}
            value={type}
            onValueChange={(v) => {
              setType(v);
              setCursors([undefined]);
            }}
          />
        </FormField>
        <form
          role="search"
          aria-label="Search invoices"
          className="flex min-w-0 flex-1 items-end gap-2"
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
              placeholder="Invoice number or ORD ID"
              prefix={<Search aria-hidden="true" size={16} />}
              data-testid="invoice-search"
            />
          </FormField>
          <Button type="submit" variant="outline" data-testid="invoice-search-submit">
            Search
          </Button>
        </form>
      </div>
      {res.state === "loading" ? (
        <LoadingRegion label="Loading invoices">
          <div data-testid="page-loading">
            <SkeletonTable rows={5} columns={6} />
          </div>
        </LoadingRegion>
      ) : res.state === "error" ? (
        <PortalLoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource={portal === "buyer" ? "Invoices" : "Finance"}
          next={next}
          restricted={portal === "buyer" ? BUYER_FINANCE_RESTRICTED : SUPPLIER_FINANCE_RESTRICTED}
          headingLevel={headingLevel}
        />
      ) : (
        <>
          <DataTable<InvoiceSummary>
            tableFrom="4xl"
            mobileStatus="below"
            label="Invoices"
            columns={columns}
            rows={res.data.items}
            getRowId={(i) => i.id}
            getRowLabel={(i) => `${i.number} (${i.id})`}
            columnToggle={false}
            mobileFieldLimit={3}
            maxHeightClass="max-h-none"
            rowActions={(i) =>
              i.file ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={pdfHref(i.id)}
                    target="_blank"
                    rel="noopener"
                    aria-label={`Download the PDF of invoice ${i.number}`}
                    data-testid={`pdf-${i.id}`}
                  >
                    Download PDF
                  </a>
                </Button>
              ) : (
                <span className="t-small text-ink-muted">No file</span>
              )
            }
            empty={
              filtered ? (
                <EmptyState
                  title="No invoices match"
                  description="Try another type or search."
                  action={
                    <Button
                      variant="outline"
                      onClick={() => {
                        setType("any");
                        setDraftQ("");
                        setQ("");
                        setCursors([undefined]);
                      }}
                      data-testid="clear-filters"
                    >
                      Clear Filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  title="No invoices yet"
                  description={
                    portal === "buyer"
                      ? "Supplier invoices for your orders appear here once Tenzen Finance records them."
                      : "Invoices for your orders appear here once Tenzen Finance records them."
                  }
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
    </section>
  );
}
