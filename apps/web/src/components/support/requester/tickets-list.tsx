"use client";
// Supplier copy of the WF-030 requester ticket screen for `/supplier/support` (F-SUP-08; RTKT-01…04, spec 03 §D).
// Same API and behaviour as the buyer screen in components/buyer (the RTKT endpoints scope to the active
// workspace); only the routes differ. Consolidate with the buyer file when that lane takes a base-path prop.
import { Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  RecordId,
  Select,
  StatusBadge,
  type Column,
} from "@tenzen/ui";
import { type ApiFailure, type MyTicketSummary, type TicketStatus } from "@/components/buyer/api";
import { listMySupplierTickets } from "../api";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import { TICKET_CATEGORY_LABELS, TICKET_STATUS_FILTERS } from "@/components/buyer/ticket-labels";

const NEXT = "/supplier/support";
const PAGE = 20;

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: MyTicketSummary[]; nextCursor: string | null };

const linkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/**
 * WF-030 "My Tickets" at `/supplier/support` (RTKT-01): the caller's own tickets from the supplier workspace, newest
 * activity first, filter by status, cursor pages. "New Ticket" opens RTKT-02.
 */
export function SupplierTicketsList() {
  const [status, setStatus] = useState<"" | TicketStatus>("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<State>({ state: "loading" });
  const seq = useRef(0);
  const page = cursors.length - 1;

  const [tick, setTick] = useState(0);
  const cursor = cursors[cursors.length - 1] ?? null;

  useEffect(() => {
    const n = ++seq.current;
    void listMySupplierTickets({ cursor, limit: PAGE, ...(status ? { status: [status] } : {}) }).then(
      (r) => {
        if (n !== seq.current) return;
        setRes(
          r.ok
            ? { state: "ready", items: r.data.items, nextCursor: r.data.nextCursor }
            : { state: "error", failure: r },
        );
      },
    );
  }, [cursor, status, tick]);

  /** Shows the skeleton, then changes what the effect loads. */
  const go = (change: () => void) => {
    setRes({ state: "loading" });
    change();
  };

  const columns: Column<MyTicketSummary>[] = [
    {
      id: "id",
      header: "Ticket",
      mobile: "field",
      hideable: false,
      cell: (t) => <RecordId id={t.id} />,
    },
    {
      id: "subject",
      header: "Subject",
      mobile: "title",
      hideable: false,
      cell: (t) => (
        <Link
          href={`/supplier/support/${t.id}`}
          className={`t-body-strong ${linkClass}`}
          data-testid="ticket-link"
        >
          {t.subject}
        </Link>
      ),
    },
    {
      id: "category",
      header: "Category",
      mobile: "field",
      cell: (t) => TICKET_CATEGORY_LABELS[t.category] ?? t.category,
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (t) => <StatusBadge domain="ticket" status={t.status} />,
    },
    {
      id: "updated",
      header: "Last Activity",
      mobile: "field",
      cell: (t) => <DateText value={t.lastMessageAt ?? t.updatedAt} />,
    },
  ];

  return (
    <div className="flex flex-col gap-6" data-testid="tickets-list">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink">My Support Tickets</h1>
          <p className="t-body-lg mt-1 text-ink-muted">
            Questions and problems you raised with Tenzen support.
          </p>
        </div>
        <Button asChild variant="primary">
          <Link href="/supplier/support/new" data-testid="ticket-new">
            <Plus aria-hidden="true" size={16} />
            New Ticket
          </Link>
        </Button>
      </header>

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <FormField label="Status" className="w-full @2xl:w-56">
            <Select
              name="status"
              options={TICKET_STATUS_FILTERS.map((f) => ({
                value: f.value || "all",
                label: f.label,
              }))}
              value={status || "all"}
              onValueChange={(v) => {
                go(() => {
                  setStatus(v === "all" ? "" : (v as TicketStatus));
                  setCursors([null]);
                });
              }}
            />
          </FormField>
        </div>
        {res.state === "loading" ? (
          <PanelSkeleton label="Loading your tickets" />
        ) : res.state === "error" ? (
          <PanelLoadFailure
            failure={res.failure}
            onRetry={() => go(() => setTick((t) => t + 1))}
            resource="your tickets"
            next={NEXT}
          />
        ) : (
          <>
            {res.items.length === 0 ? (
              <div data-testid="tickets-empty">
                <EmptyState
                  title={status ? "No tickets with this status" : "No support tickets yet"}
                  description={
                    status
                      ? "Choose another status to see your other tickets."
                      : "If something isn't working or you have a question, create a ticket and our support team will reply here."
                  }
                  headingLevel={2}
                  {...(status
                    ? {}
                    : {
                        action: (
                          <Button asChild variant="secondary">
                            <Link href="/supplier/support/new">Create a Ticket</Link>
                          </Button>
                        ),
                      })}
                />
              </div>
            ) : (
              <DataTable
                label="My support tickets"
                columns={columns}
                rows={res.items}
                getRowId={(t) => t.id}
                getRowLabel={(t) => `${t.id} ${t.subject}`}
                manualSort
                tableFrom="3xl"
              />
            )}
            {page > 0 || res.nextCursor ? (
              <CursorPagination
                hasPrev={page > 0}
                hasNext={!!res.nextCursor}
                onPrev={() => go(() => setCursors((c) => c.slice(0, -1)))}
                onNext={() => {
                  const nc = res.nextCursor;
                  if (nc) go(() => setCursors((c) => [...c, nc]));
                }}
              />
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}
