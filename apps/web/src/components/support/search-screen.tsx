"use client";
// `/support/search` customer and record lookup (spec 07 "Customer lookup"; F-SUPP-11; TKT-14). One search over buyers,
// suppliers, users, orders, RFQs, inquiries, shipments and tickets (at most 5 per group), with a type filter. A result
// opens a quick view at `?type=…&id=…` (the backend `link`): labels and statuses only, never amounts or bank details
// (BR-TKT-11), the requester's recent tickets (TKT-02 search) and "New Ticket" for a user (TKT-03 on behalf).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { LOOKUP_TYPE_VALUES, type LookupResult, type LookupType } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  FormField,
  Input,
  RecordId,
  TicketPriorityBadge,
  TicketStatusBadge,
} from "@tenzen/ui";
import { listTickets, lookup } from "./api";
import { ListSkeleton, LoadFailure, PageHeader, SlaCell, Stack, linkClass, useResource } from "./common";
import { LOOKUP_TYPE_LABELS, humanise } from "./labels";

type Item = LookupResult["groups"][number]["items"][number];
const SINGULAR: Record<LookupType, string> = {
  buyer: "Buyer",
  supplier: "Supplier",
  user: "User",
  order: "Order",
  rfq: "RFQ",
  inquiry: "Inquiry",
  shipment: "Shipment",
  ticket: "Ticket",
};

function searchUrl(q: string, types: readonly LookupType[], target?: { type: LookupType; id: string } | null) {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (types.length && types.length < LOOKUP_TYPE_VALUES.length) for (const t of types) p.append("types", t);
  if (target) {
    p.set("type", target.type);
    p.set("id", target.id);
  }
  const s = p.toString();
  return `/support/search${s ? `?${s}` : ""}`;
}

export function SearchScreen({
  initialQ,
  initialTypes,
  target,
  canCreateTicket,
}: {
  initialQ: string;
  initialTypes: readonly LookupType[];
  target: { type: LookupType; id: string } | null;
  canCreateTicket: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(initialQ);
  const [q, setQ] = useState(initialQ);
  const [types, setTypes] = useState<LookupType[]>(initialTypes.length ? [...initialTypes] : [...LOOKUP_TYPE_VALUES]);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ type: LookupType; item: Item } | null>(null);
  const [current, setCurrent] = useState(target);

  const { res, reload } = useResource(
    () =>
      q.length >= 2
        ? lookup(q, types.length === LOOKUP_TYPE_VALUES.length ? undefined : types)
        : Promise.resolve({ ok: true as const, data: { groups: [] } as LookupResult }),
    [q, types],
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (v.length < 2) return setError("Type at least 2 characters.");
    if (!types.length) return setError("Choose at least one record type.");
    setError(null);
    setQ(v);
    router.replace(searchUrl(v, types, current), { scroll: false });
  };
  const toggle = (t: LookupType, on: boolean) =>
    setTypes((cur) => (on ? LOOKUP_TYPE_VALUES.filter((x) => x === t || cur.includes(x)) : cur.filter((x) => x !== t)));

  const open = (type: LookupType, item: Item) => {
    if (type === "ticket") return router.push(item.link);
    setPicked({ type, item });
    const next = { type, id: item.id };
    setCurrent(next);
    router.replace(searchUrl(q, types, next), { scroll: false });
  };

  const groups = res.state === "ready" ? res.data.groups.filter((g) => g.items.length) : [];

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-search">
      <PageHeader title="Customer lookup" subtitle="Find buyers, suppliers, users, orders, RFQs, inquiries, shipments and tickets." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <Card className="flex min-w-0 flex-col gap-4">
          <form role="search" noValidate onSubmit={submit} className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-2">
              <FormField label="Search" error={error} hint="Name, e-mail, company or an ID such as BUY-2001, ORD-24018, SHP-7741." className="min-w-0 flex-1 basis-64">
                <Input type="search" value={draft} maxLength={100} onChange={(e) => setDraft(e.target.value)} invalid={!!error} data-testid="search-input" />
              </FormField>
              <Button type="submit" variant="primary" data-testid="search-submit">
                <Search aria-hidden="true" size={16} />
                Search
              </Button>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="t-small-strong text-ink">Record types</legend>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-4">
                {LOOKUP_TYPE_VALUES.map((t) => (
                  <Checkbox key={t} label={LOOKUP_TYPE_LABELS[t]} checked={types.includes(t)} onCheckedChange={(c) => toggle(t, c === true)} />
                ))}
              </div>
            </fieldset>
          </form>

          {q.length < 2 ? (
            <div data-testid="search-idle">
              <EmptyState headingLevel={2} title="Search for a customer or a record" description="Results show here, grouped by type. Choose one to see its quick view." />
            </div>
          ) : res.state === "loading" ? (
            <ListSkeleton label="Searching" columns={3} />
          ) : res.state === "error" ? (
            <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="search results" next={searchUrl(q, types)} />
          ) : groups.length === 0 ? (
            <div data-testid="search-empty">
              <EmptyState headingLevel={2} title={`No results for "${q}"`} description="Check the spelling, try an ID, or include more record types." />
            </div>
          ) : (
            <div className="flex flex-col gap-5" data-testid="search-results">
              {groups.map((g) => (
                <section key={g.type} aria-labelledby={`group-${g.type}`} data-group={g.type}>
                  <h2 id={`group-${g.type}`} className="t-h4 mb-2 text-ink">
                    {LOOKUP_TYPE_LABELS[g.type]} <span className="t-small text-ink-muted">({g.items.length})</span>
                  </h2>
                  <ul className="m-0 flex list-none flex-col gap-1 p-0">
                    {g.items.map((it) => {
                      const active = current?.type === g.type && current.id === it.id;
                      return (
                        <li key={it.id}>
                          <a
                            href={it.link}
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                              e.preventDefault();
                              open(g.type, it);
                            }}
                            aria-current={active ? "true" : undefined}
                            className={`flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent ${active ? "border-brand-orange bg-surface-raised" : "border-line hover:bg-surface-raised"}`}
                            data-testid={`search-result-${g.type}`}
                          >
                            <span className="flex min-w-0 flex-col">
                              <span className="t-body break-words text-ink">{it.label}</span>
                              {it.sublabel ? <span className="t-small break-words text-ink-muted">{it.sublabel}</span> : null}
                            </span>
                            {it.status ? <Badge tone="neutral">{humanise(it.status)}</Badge> : null}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </Card>

        <aside aria-label="Quick view" className="min-w-0">
          {current ? (
            <QuickView
              key={`${current.type}:${current.id}`}
              target={current}
              known={picked && picked.type === current.type && picked.item.id === current.id ? picked.item : null}
              canCreateTicket={canCreateTicket}
              onClose={() => {
                setCurrent(null);
                setPicked(null);
                router.replace(searchUrl(q, types), { scroll: false });
              }}
            />
          ) : (
            <Card className="flex flex-col gap-2" data-testid="quick-view-empty">
              <h2 className="t-h4 text-ink">Quick view</h2>
              <p className="t-body text-ink-muted">Choose a result to see its details and recent tickets.</p>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

function QuickView({
  target,
  known,
  canCreateTicket,
  onClose,
}: {
  target: { type: LookupType; id: string };
  known: Item | null;
  canCreateTicket: boolean;
  onClose: () => void;
}) {
  // Users are found by name / e-mail, not by their id: without the clicked row we show the id only.
  const record = useResource<Item | null>(
    () =>
      known || target.type === "user"
        ? Promise.resolve({ ok: true as const, data: known as Item | null })
        : lookup(target.id, [target.type]).then((r) =>
            r.ok
              ? {
                  ok: true as const,
                  data: r.data.groups.flatMap((g) => g.items).find((i) => i.id.toUpperCase() === target.id.toUpperCase()) ?? null,
                }
              : r,
          ),
    [target.type, target.id, known?.id],
  );
  const item = record.res.state === "ready" ? record.res.data : null;
  const ticketQuery =
    target.type === "user" ? (item?.sublabel ?? null) : target.type === "buyer" || target.type === "supplier" ? (item?.label ?? null) : target.id;
  const tickets = useResource(
    () =>
      ticketQuery && ticketQuery.length >= 2
        ? listTickets({ q: ticketQuery, sort: "updated_desc", limit: 5 })
        : Promise.resolve({ ok: true as const, data: { items: [], nextCursor: null, viewCounts: {} } }),
    [ticketQuery],
  );
  const next = `/support/search?type=${target.type}&id=${encodeURIComponent(target.id)}`;

  return (
    <Card className="flex flex-col gap-4" data-testid="quick-view" data-type={target.type} data-id={target.id}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="t-h4 text-ink">{SINGULAR[target.type]}</h2>
        <Button size="sm" variant="ghost" onClick={onClose} data-testid="quick-view-close">
          Close
        </Button>
      </div>
      {record.res.state === "loading" ? (
        <ListSkeleton label="Loading the record" columns={2} />
      ) : record.res.state === "error" ? (
        <LoadFailure failure={record.res.failure} onRetry={() => void record.reload()} resource="this record" next={next} />
      ) : !item && target.type !== "user" ? (
        <p className="t-body text-ink-muted" data-testid="quick-view-missing">
          We couldn&apos;t find <RecordId id={target.id} />. It may have been removed.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <Stack title={item?.label ?? "User account"} sub={item?.sublabel ?? (target.type === "user" ? target.id : null)} />
          {target.type !== "user" ? <RecordId id={target.id} /> : null}
          {item?.status ? (
            <p>
              <Badge tone="neutral">{humanise(item.status)}</Badge>
            </p>
          ) : null}
          <p className="t-small text-ink-muted">Support sees labels and statuses only. Amounts and bank details stay with Finance.</p>
        </div>
      )}
      {target.type === "user" && canCreateTicket ? (
        <div>
          <Button asChild variant="secondary" size="sm">
            <Link
              href={`/support/tickets/new?requester=${encodeURIComponent(target.id)}${item?.label ? `&name=${encodeURIComponent(item.label)}` : ""}`}
              data-testid="quick-view-new-ticket"
            >
              New Ticket for This User
            </Link>
          </Button>
        </div>
      ) : null}
      <section aria-labelledby="qv-tickets" className="flex flex-col gap-2">
        <h3 id="qv-tickets" className="t-small-strong text-ink">
          Recent tickets
        </h3>
        {!ticketQuery ? (
          <p className="t-small text-ink-muted">Search for this user by name or e-mail to see their tickets.</p>
        ) : tickets.res.state === "loading" ? (
          <p className="t-small text-ink-muted" role="status">
            Loading tickets…
          </p>
        ) : tickets.res.state === "error" ? (
          <LoadFailure failure={tickets.res.failure} onRetry={() => void tickets.reload()} resource="tickets" next={next} />
        ) : tickets.res.data.items.length === 0 ? (
          <p className="t-small text-ink-muted" data-testid="quick-view-no-tickets">
            No tickets found.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="quick-view-tickets">
            {tickets.res.data.items.map((t) => (
              <li key={t.id} className="flex flex-col gap-1 rounded-md border border-line p-2">
                <Link href={`/support/tickets/${t.id}`} className={`t-body ${linkClass}`}>
                  {t.subject}
                </Link>
                <span className="flex flex-wrap items-center gap-2">
                  <RecordId id={t.id} />
                  <TicketStatusBadge status={t.status} />
                  <TicketPriorityBadge priority={t.priority} />
                  <SlaCell sla={t.sla} variant="text" />
                </span>
              </li>
            ))}
          </ul>
        )}
        {ticketQuery ? (
          <Link href={`/support/tickets?q=${encodeURIComponent(ticketQuery)}`} className={`t-small ${linkClass}`}>
            See all matching tickets
          </Link>
        ) : null}
      </section>
    </Card>
  );
}
