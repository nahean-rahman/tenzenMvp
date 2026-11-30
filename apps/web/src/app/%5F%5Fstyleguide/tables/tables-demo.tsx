"use client";
import {
  Button,
  DataTable,
  DateText,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Money,
  RecordId,
  StatusBadge,
  VerificationBadge,
  type Column,
  type VerificationLevel,
} from "@tenzen/ui";
import { MoreVertical } from "lucide-react";
import { useState } from "react";
import { DemoSection } from "../section";

interface SupplierRow {
  id: string;
  name: string;
  type: string;
  location: string;
  level: VerificationLevel;
  since: number;
  staff: number;
  response: string;
}
const SUPPLIERS: SupplierRow[] = [
  {
    id: "SUP-1001",
    name: "Rupsha Jute Mills Ltd.",
    type: "Manufacturer + Exporter",
    location: "Khulna",
    level: "verified_exporter",
    since: 1998,
    staff: 850,
    response: "96% · 6h",
  },
  {
    id: "SUP-1002",
    name: "Ananta Apparels Ltd.",
    type: "Manufacturer + Exporter",
    location: "Gazipur",
    level: "audited",
    since: 2004,
    staff: 4200,
    response: "92% · 9h",
  },
  {
    id: "SUP-1003",
    name: "Meghna Denim Mills",
    type: "Manufacturer",
    location: "Narayanganj",
    level: "verified_exporter",
    since: 2009,
    staff: 2600,
    response: "89% · 12h",
  },
  {
    id: "SUP-1004",
    name: "Padma Leather Crafts",
    type: "Manufacturer",
    location: "Savar (Hemayetpur)",
    level: "verified",
    since: 2012,
    staff: 320,
    response: "94% · 5h",
  },
  {
    id: "SUP-1005",
    name: "Shapla Footwear Industries",
    type: "Manufacturer + Exporter",
    location: "Chattogram EPZ",
    level: "audited",
    since: 2007,
    staff: 1900,
    response: "91% · 10h",
  },
  {
    id: "SUP-1014",
    name: "Tangail Weavers Co-op",
    type: "Trader",
    location: "Tangail",
    level: "unverified",
    since: 2018,
    staff: 40,
    response: "72% · 30h",
  },
];

const supplierColumns: Column<SupplierRow>[] = [
  {
    id: "supplier",
    header: "Supplier",
    hideable: false,
    mobile: "title",
    sortValue: (r) => r.name,
    cell: (r) => (
      <span className="flex flex-col">
        <span className="t-body-strong text-ink">{r.name}</span>
        <RecordId id={r.id} className="text-ink-muted" />
      </span>
    ),
  },
  { id: "type", header: "Type", sortValue: (r) => r.type, cell: (r) => r.type, mobile: "field" },
  {
    id: "location",
    header: "Location",
    sortValue: (r) => r.location,
    cell: (r) => r.location,
    mobile: "field",
  },
  {
    id: "level",
    header: "Level",
    sortValue: (r) => r.level,
    cell: (r) =>
      r.level === "unverified" ? (
        <span className="text-ink-muted">Unverified</span>
      ) : (
        <VerificationBadge level={r.level} />
      ),
    mobile: "status",
  },
  {
    id: "since",
    header: "Since",
    align: "right",
    sortValue: (r) => r.since,
    cell: (r) => r.since,
    defaultHidden: true,
  },
  {
    id: "staff",
    header: "Staff",
    align: "right",
    sortValue: (r) => r.staff,
    cell: (r) => r.staff.toLocaleString("en-US"),
    defaultHidden: true,
  },
  { id: "response", header: "Response", cell: (r) => r.response, mobile: "field" },
];

interface OrderRow {
  id: string;
  supplier: string;
  amountMinor: bigint;
  status: string;
  eta: string | null;
}
const ORDERS: OrderRow[] = [
  {
    id: "ORD-24031",
    supplier: "Rupsha Jute Mills",
    amountMinor: 725000n,
    status: "pending_supplier_acceptance",
    eta: null,
  },
  {
    id: "ORD-24018",
    supplier: "Rupsha Jute Mills",
    amountMinor: 1656000n,
    status: "in_transit",
    eta: "2026-12-12",
  },
  {
    id: "ORD-24011",
    supplier: "Ananta Apparels",
    amountMinor: 2240000n,
    status: "processing",
    eta: null,
  },
  {
    id: "ORD-23987",
    supplier: "Shapla Footwear",
    amountMinor: 1980000n,
    status: "delivered",
    eta: null,
  },
  {
    id: "ORD-23950",
    supplier: "Nakshi Home Textiles",
    amountMinor: 1635000n,
    status: "payment_cleared",
    eta: null,
  },
  {
    id: "ORD-23902",
    supplier: "Sundarban Seafood",
    amountMinor: 7260000n,
    status: "completed",
    eta: null,
  },
];

const orderColumns: Column<OrderRow>[] = [
  {
    id: "id",
    header: "Order",
    hideable: false,
    mobile: "title",
    sortValue: (r) => r.id,
    cell: (r) => <RecordId id={r.id} />,
  },
  {
    id: "supplier",
    header: "Supplier",
    sortValue: (r) => r.supplier,
    cell: (r) => r.supplier,
    mobile: "field",
  },
  {
    id: "amount",
    header: "Amount",
    align: "right",
    sortValue: (r) => r.amountMinor,
    cell: (r) => <Money amountMinor={r.amountMinor} />,
    mobile: "field",
  },
  {
    id: "eta",
    header: "ETA",
    sortValue: (r) => r.eta,
    cell: (r) => (r.eta ? <DateText value={`${r.eta}T00:00:00Z`} /> : "–"),
    mobile: "field",
  },
  {
    id: "status",
    header: "Status",
    mobile: "status",
    sortValue: (r) => r.status,
    cell: (r) => <StatusBadge domain="order" status={r.status} />,
  },
];

/** Many fixed-width columns, each cell carrying sr-only context (the WF-127 wide-table case). */
const wideColumns: Column<OrderRow>[] = Array.from({ length: 12 }, (_, i) => ({
  id: `c${i}`,
  header: `Field ${i + 1}`,
  ...(i === 0 ? { mobile: "title" as const } : {}),
  cell: (r: OrderRow) => (
    <span className="inline-block min-w-32 whitespace-nowrap">
      {r.id}
      <span className="sr-only"> field {i + 1} of order {r.id}</span>
    </span>
  ),
}));

export function TablesDemo() {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState(true);
  return (
    <>
      <DemoSection
        id="wf-127-column-toggle"
        title="Column toggle"
        intro="Choose which columns to show. The identifier column is always visible; Reset Columns restores the defaults."
      >
        <DataTable
          label="Suppliers"
          columns={supplierColumns}
          rows={SUPPLIERS}
          getRowId={(r) => r.id}
          getRowLabel={(r) => r.name}
          defaultSort={{ columnId: "supplier", direction: "asc" }}
        />
      </DemoSection>

      <DemoSection
        id="wf-127-selection"
        title="Row selection and bulk actions"
        intro="Select rows to reveal the bulk bar. Row actions live in a menu."
      >
        <DataTable
          label="Orders"
          columns={orderColumns}
          rows={ORDERS}
          getRowId={(r) => r.id}
          selectable
          selectedIds={selected}
          onSelectedIdsChange={setSelected}
          columnToggle={false}
          bulkActions={() => (
            <>
              <Button variant="primary" size="sm">
                Bulk Approve
              </Button>
              <Button variant="outline" size="sm">
                Export Selected
              </Button>
            </>
          )}
          rowActions={(r) => (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  label={`Actions for ${r.id}`}
                  icon={<MoreVertical size={16} />}
                  variant="ghost"
                  size="sm"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem>View order</DropdownMenuItem>
                <DropdownMenuItem>Message supplier</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        />
      </DemoSection>

      <DemoSection
        id="wf-127-empty"
        title="Empty state"
        intro="No results for these filters: say why and offer one next step."
      >
        <DataTable
          label="Filtered orders"
          columns={orderColumns}
          rows={filter ? [] : ORDERS}
          getRowId={(r) => r.id}
          columnToggle={false}
          empty={
            <EmptyState
              title="No orders match these filters"
              description="Try removing a filter or widening the date range."
              action={
                <Button variant="outline" onClick={() => setFilter(false)}>
                  Clear Filters
                </Button>
              }
            />
          }
        />
      </DemoSection>

      <DemoSection
        id="wf-127-wide"
        title="Wide table"
        intro="More columns than fit: the table scrolls inside its own box. Screen-reader-only text in cells stays inside that box, so the page never scrolls sideways."
      >
        <DataTable
          label="Order lines"
          columns={wideColumns}
          rows={ORDERS}
          getRowId={(r) => r.id}
          columnToggle={false}
        />
      </DemoSection>

      <DemoSection id="wf-127-responsive" title="Responsive rule">
        <p className="t-body max-w-3xl text-ink-muted">
          Below 768px every table becomes a card list: title, status, up to three key fields and an
          actions menu. Tables never scroll the page; on tablet and desktop the table scrolls inside
          its own frame and keeps its header in view.
        </p>
      </DemoSection>
    </>
  );
}
