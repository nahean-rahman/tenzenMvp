"use client";
// WF-046 `/supplier/rfqs` (SRFQ-01; spec 05 §8) and spec-only `/supplier/rfqs/saved` (SRFQ-01 `saved=true`): the RFQ
// marketplace feed. Matching / All toggle (plain feed only, T3-13), the 05 §8 filters (URL state, M2 discovery
// patterns), search by RFQ id or title, sort, cursor pages. Each RFQ is the DS RfqOpportunityCard: buyer summary only
// (BR-RFQ-13), response status, Save (SRFQ-03/04) and Not interested (SRFQ-05: hidden for this user while
// FF_RFQ_FEED_RULES is off, no undo; per company with Undo, SRFQ-06, and a "Hidden" list while it is on). The
// server's quote lock (BR-VER-13) replaces Quote Now with the reason and, for verification reasons, a link to the
// Verification Center. Save / Not interested need supplier.rfqs.write and are not offered in view-as sessions.
import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { formatDate } from "@tenzen/shared";
import {
  ActiveFilterChips,
  Button,
  cn,
  CursorPagination,
  EmptyState,
  FilterSheet,
  FormField,
  InlineAlert,
  Input,
  LoadingRegion,
  NoResultsState,
  RFQ_RESPONSE_STATUS,
  RfqOpportunityCard,
  RfqOpportunityCardSkeleton,
  SegmentedControl,
  SortSelect,
  type ActiveFilter,
} from "@tenzen/ui";
import Link from "@/components/link";
import { focusAfter, isShown } from "@/lib/focus-after";
import { PanelLoadFailure } from "@/components/buyer/states";
import {
  describeFailure,
  dismissRfq,
  listSupplierRfqs,
  saveRfq,
  undoDismissRfq,
  type ApiFailure,
  type SupplierRfqCard,
} from "./api";
import { FeedFilterPanel, type CategoryOption, type CountryOption } from "./feed-filters";
import {
  FEED_PATH,
  SAVED_PATH,
  activeFilterCount,
  clearFilters,
  feedApiQuery,
  feedHref,
  parseFeedFilters,
  type FeedFilters,
  type FeedMode,
} from "./feed-query";
import { composerHref, ONBOARDING_PATH, quotationHref, rfqHref, VERIFICATION_PATH, type AccountPending } from "./links";

const SORT_OPTIONS = [
  { value: "posted_desc", label: "Newest first" },
  { value: "deadline_asc", label: "Deadline soonest" },
];

// WF-046 toggle labels ("Matched to My Categories" / "All Open"); the wireframe's counts have no contract field.
const VIEW_OPTIONS = [
  { value: "matching", label: "Matched to My Categories" },
  { value: "all", label: "All Open" },
];

type Notice = { tone: "success" | "error"; text: string } | null;

export interface RfqFeedProps {
  mode: FeedMode;
  categories: readonly CategoryOption[];
  countries: readonly CountryOption[];
  /** supplier.rfqs.write and not a view-as session. */
  canWrite: boolean;
  /** `supplier.quotations.write` and not a view-as session: Quote Now. Without it the card has no quote action. */
  canQuote: boolean;
  /** `supplier.quotations.view`: the link to the company's existing quotation. */
  canViewQuotations: boolean;
  /** FF_RFQ_FEED_RULES (B-72): Not interested per company with Undo and a Hidden list. */
  feedRules: boolean;
  /**
   * The company is not active yet (`pending`), see `SupplierRfqStanding` (B-81, approved D-31): `verification` =
   * registration finished, so open `all_verified` RFQs show read-only with the quote lock; `registration` = still
   * registering, so only invited RFQs show. The feed says why and links to the next step (UX-3, M3 UX review).
   */
  accountPending?: AccountPending;
}

const tabClass = (active: boolean) =>
  cn(
    "t-body-strong relative -mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-1 whitespace-nowrap text-ink-muted md:min-h-10",
    "rounded-t-sm transition-colors duration-(--duration-base) hover:text-ink",
    "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
    active && "border-brand-orange text-ink",
  );

export function RfqFeed({
  mode,
  categories,
  countries,
  canWrite,
  canQuote,
  canViewQuotations,
  feedRules,
  accountPending = false,
}: RfqFeedProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filters = useMemo(
    () => parseFeedFilters(searchParams, { hiddenAllowed: mode === "feed" && feedRules }),
    [searchParams, mode, feedRules],
  );
  const [sheetOpen, setSheetOpen] = useState(false);

  const go = (next: FeedFilters) => {
    const href = feedHref(mode, next);
    router.push(href, { scroll: false });
  };
  const count = activeFilterCount(filters);
  const clearAll = () => go(clearFilters(filters));
  const query = feedApiQuery(mode, filters, null);

  const catLabel = new Map(categories.map((c) => [c.value, c.label]));
  const countryLabel = new Map(countries.map((c) => [c.value, c.label]));
  const chips: ActiveFilter[] = [];
  if (filters.q) chips.push({ key: "q", label: `Search: ${filters.q}` });
  if (filters.category)
    chips.push({ key: "category", label: catLabel.get(filters.category) ?? filters.category });
  if (filters.destinationCountry)
    chips.push({
      key: "destinationCountry",
      label: `Destination: ${countryLabel.get(filters.destinationCountry) ?? filters.destinationCountry}`,
    });
  if (filters.buyerCountry)
    chips.push({
      key: "buyerCountry",
      label: `Buyer country: ${countryLabel.get(filters.buyerCountry) ?? filters.buyerCountry}`,
    });
  if (filters.quantityMin !== null || filters.quantityMax !== null) {
    const fmt = (n: number) => n.toLocaleString("en-US");
    chips.push({
      key: "quantity",
      label:
        filters.quantityMin !== null && filters.quantityMax !== null
          ? `Quantity: ${fmt(filters.quantityMin)} – ${fmt(filters.quantityMax)}`
          : filters.quantityMin !== null
            ? `Quantity: from ${fmt(filters.quantityMin)}`
            : `Quantity: up to ${fmt(filters.quantityMax!)}`,
    });
  }
  if (filters.deadlineBefore)
    chips.push({ key: "deadlineBefore", label: `Deadline by ${dayText(filters.deadlineBefore)}` });
  if (filters.postedAfter)
    chips.push({ key: "postedAfter", label: `Posted since ${dayText(filters.postedAfter)}` });
  for (const c of filters.certifications) chips.push({ key: `cert:${c}`, label: c });
  for (const s of filters.responseStatus)
    chips.push({ key: `status:${s}`, label: RFQ_RESPONSE_STATUS[s].label });

  const removeChip = (key: string) => {
    const f = { ...filters };
    if (key === "q") f.q = "";
    else if (key === "category") f.category = null;
    else if (key === "destinationCountry") f.destinationCountry = null;
    else if (key === "buyerCountry") f.buyerCountry = null;
    else if (key === "quantity") {
      f.quantityMin = null;
      f.quantityMax = null;
    } else if (key === "deadlineBefore") f.deadlineBefore = null;
    else if (key === "postedAfter") f.postedAfter = null;
    else if (key.startsWith("cert:"))
      f.certifications = f.certifications.filter((c) => c !== key.slice(5));
    else if (key.startsWith("status:"))
      f.responseStatus = f.responseStatus.filter((s) => s !== key.slice(7));
    go(f);
  };

  const panel = (hideTitle: boolean) => (
    <FeedFilterPanel
      filters={filters}
      onChange={go}
      onClearAll={clearAll}
      activeCount={count}
      categories={categories}
      countries={countries}
      hideTitle={hideTitle}
    />
  );

  const title = mode === "saved" ? "Saved RFQs" : "RFQ Marketplace";
  const subtitle =
    mode === "saved"
      ? "RFQs you saved. They stay here after they close, as long as your company can still see them."
      : "Open RFQs matching your categories. Quote before the deadline.";

  return (
    <div className="flex flex-col gap-6" data-testid="rfq-feed" data-mode={mode}>
      <header className="min-w-0">
        <h1 className="t-h1 text-ink">{title}</h1>
        <p className="t-body-lg mt-1 text-ink-muted">{subtitle}</p>
      </header>

      {accountPending ? (
        <div data-testid="rfq-feed-pending" data-standing={accountPending}>
          <InlineAlert
            tone="info"
            title="Your company isn't verified yet"
            action={
              <Button asChild variant="outline" size="sm">
                {accountPending === "registration" ? (
                  <Link href={ONBOARDING_PATH}>Finish registration</Link>
                ) : (
                  <Link href={VERIFICATION_PATH}>Go to Verification</Link>
                )}
              </Button>
            }
          >
            {accountPending === "registration"
              ? "Finish your registration to browse open RFQs. Until then you see only RFQs a buyer invited your company to."
              : "You can read open RFQs for verified suppliers, but you can quote only after Tenzen approves your verification."}
          </InlineAlert>
        </div>
      ) : null}

      <nav aria-label="RFQ lists" data-testid="rfq-tabs">
        <ul className="flex gap-6 overflow-x-auto border-b border-line">
          <li className="shrink-0">
            <Link
              href={FEED_PATH}
              aria-current={mode === "feed" && !filters.hidden ? "page" : undefined}
              className={tabClass(mode === "feed" && !filters.hidden)}
              data-testid="rfq-tab-feed"
            >
              Opportunities
            </Link>
          </li>
          <li className="shrink-0">
            <Link
              href={SAVED_PATH}
              aria-current={mode === "saved" ? "page" : undefined}
              className={tabClass(mode === "saved")}
              data-testid="rfq-tab-saved"
            >
              Saved
            </Link>
          </li>
          {feedRules ? (
            <li className="shrink-0">
              <Link
                href={`${FEED_PATH}?hidden=1`}
                aria-current={filters.hidden ? "page" : undefined}
                className={tabClass(filters.hidden)}
                data-testid="rfq-tab-hidden"
              >
                Hidden
              </Link>
            </li>
          ) : null}
        </ul>
      </nav>

      <div className="flex flex-col gap-4 md:flex-row md:flex-wrap md:items-end md:justify-between">
        {mode === "feed" && !filters.hidden ? (
          <SegmentedControl
            label="Which RFQs"
            options={VIEW_OPTIONS}
            value={filters.view}
            onValueChange={(v) => go({ ...filters, view: v === "all" ? "all" : "matching" })}
            className="self-start"
          />
        ) : null}
        <SearchForm key={filters.q} q={filters.q} onSearch={(q) => go({ ...filters, q })} />
      </div>

      {/* The filter column needs the room of lg: at 768–1023 px, beside the portal sidebar, the cards' action row
          overflowed into it, so the Filters sheet serves up to lg. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="hidden min-w-0 lg:block" aria-label="RFQ filters">
          {panel(false)}
        </aside>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <FilterSheet
              open={sheetOpen}
              onOpenChange={setSheetOpen}
              activeCount={count}
              onApply={() => undefined}
              onClearAll={clearAll}
              triggerClassName="md:inline-flex lg:hidden"
            >
              {panel(true)}
            </FilterSheet>
            <SortSelect
              options={SORT_OPTIONS}
              value={filters.sort}
              onValueChange={(v) =>
                go({ ...filters, sort: v === "deadline_asc" ? "deadline_asc" : "posted_desc" })
              }
              className="md:ml-auto"
            />
          </div>
          {/* Always mounted (A11Y-01): focus lands here after the last chip is removed. */}
          <ActiveFilterChips
            filters={chips}
            onRemove={removeChip}
            onClearAll={clearAll}
            {...(chips.length ? {} : { className: "sr-only" })}
          />
          <FeedResults
            key={`${pathname}?${query}`}
            mode={mode}
            filters={filters}
            filtered={count > 0}
            canWrite={canWrite}
            canQuote={canQuote}
            canViewQuotations={canViewQuotations}
            feedRules={feedRules}
            accountPending={accountPending}
            onClear={clearAll}
            onShowAll={() => go({ ...filters, view: "all" })}
          />
        </div>
      </div>
    </div>
  );
}

/** Search by RFQ id or title (SRFQ-01 `q`); remounted when the URL's `q` changes. */
function SearchForm({ q, onSearch }: { q: string; onSearch: (q: string) => void }) {
  const [text, setText] = useState(q);
  return (
    <form
      role="search"
      aria-label="Search RFQs"
      className="flex min-w-0 flex-1 items-end gap-2 md:max-w-md"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSearch(text.trim().slice(0, 200));
      }}
    >
      <FormField label="Search by RFQ ID or title" className="min-w-0 flex-1">
        <Input
          type="search"
          value={text}
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
          data-testid="rfq-search"
        />
      </FormField>
      <Button type="submit" variant="secondary" iconLeft={<Search aria-hidden="true" size={16} />}>
        Search
      </Button>
    </form>
  );
}

const dayText = (d: string) => formatDate(`${d}T00:00:00Z`);

type Load =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: SupplierRfqCard[]; nextCursor: string | null };

/** One query's results (remounted per query, so paging starts fresh): states, cards, card actions, pages. */
function FeedResults({
  mode,
  filters,
  filtered,
  canWrite,
  canQuote,
  canViewQuotations,
  feedRules,
  accountPending,
  onClear,
  onShowAll,
}: {
  mode: FeedMode;
  accountPending: AccountPending;
  filters: FeedFilters;
  filtered: boolean;
  canWrite: boolean;
  canQuote: boolean;
  canViewQuotations: boolean;
  feedRules: boolean;
  onClear: () => void;
  onShowAll: () => void;
}) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice>(null);
  const seq = useRef(0);
  const cursor = cursors[cursors.length - 1] ?? null;
  const query = feedApiQuery(mode, filters, cursor);

  useEffect(() => {
    const n = ++seq.current;
    void listSupplierRfqs(query).then((r) => {
      if (n !== seq.current) return;
      setLoad(
        r.ok
          ? { state: "ready", items: r.data.items, nextCursor: r.data.nextCursor }
          : { state: "error", failure: r },
      );
    });
  }, [query, tick]);

  const patch = (id: string, p: Partial<SupplierRfqCard>) =>
    setLoad((l) =>
      l.state === "ready"
        ? { ...l, items: l.items.map((x) => (x.id === id ? { ...x, ...p } : x)) }
        : l,
    );
  const busy = (id: string, on: boolean) =>
    setPending((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  const toggleSave = async (r: SupplierRfqCard, next: boolean) => {
    busy(r.id, true);
    patch(r.id, { saved: next });
    const res = await saveRfq(r.id, next);
    busy(r.id, false);
    if (res.ok) {
      setNotice({
        tone: "success",
        text: next ? `${r.id} was saved. Find it under Saved.` : `${r.id} was removed from Saved.`,
      });
    } else {
      patch(r.id, { saved: !next });
      setNotice({ tone: "error", text: actionFailure(res, next ? "save this RFQ" : "remove it") });
    }
  };

  const dismiss = async (r: SupplierRfqCard) => {
    busy(r.id, true);
    const res = await dismissRfq(r.id);
    busy(r.id, false);
    if (res.ok) {
      patch(r.id, { dismissed: true });
      focusAfterDismiss(r.id, feedRules);
      setNotice({
        tone: "success",
        text:
          res.data.scope === "company"
            ? `${r.id} is hidden for your company. Find it under Hidden.`
            : `${r.id} is hidden for you. Your teammates still see it.`,
      });
    } else {
      setNotice({ tone: "error", text: actionFailure(res, "hide this RFQ") });
    }
  };

  const restore = async (r: SupplierRfqCard) => {
    busy(r.id, true);
    const res = await undoDismissRfq(r.id);
    busy(r.id, false);
    if (res.ok) {
      patch(r.id, { dismissed: false });
      // Undo unmounts too: back to the restored card's title link.
      focusAfter(() =>
        document.querySelector<HTMLElement>(
          `[data-testid="rfq-feed-item"][data-rfq-id="${r.id}"] article :is(h2,h3,h4) a`,
        ),
      );
      setNotice({ tone: "success", text: `${r.id} shows in your RFQ feed again.` });
    } else {
      setNotice({ tone: "error", text: actionFailure(res, "undo that") });
    }
  };

  const next = mode === "saved" ? SAVED_PATH : FEED_PATH;

  return (
    <div className="flex flex-col gap-4" data-testid="rfq-feed-results">
      <div aria-live="polite" data-testid="rfq-feed-notice">
        {notice ? (
          <InlineAlert tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.text}
          </InlineAlert>
        ) : null}
      </div>
      {load.state === "loading" ? (
        <LoadingRegion label="Loading RFQs" className="flex flex-col gap-4">
          <RfqOpportunityCardSkeleton />
          <RfqOpportunityCardSkeleton />
          <RfqOpportunityCardSkeleton />
        </LoadingRegion>
      ) : load.state === "error" ? (
        <PanelLoadFailure
          failure={load.failure}
          onRetry={() => {
            setLoad({ state: "loading" });
            setTick((t) => t + 1);
          }}
          resource="RFQs"
          next={next}
          exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
        />
      ) : load.items.length === 0 ? (
        <div data-testid="rfq-feed-empty">
          {filtered ? (
            <NoResultsState
              noun="RFQs"
              hasFilters
              onClearFilters={onClear}
              {...(filters.q ? { query: filters.q } : {})}
              headingLevel={2}
              linkComponent={Link}
            />
          ) : mode === "saved" ? (
            <EmptyState
              headingLevel={2}
              title="No saved RFQs yet"
              description="Save an RFQ from the feed to keep it here while you prepare your quotation."
              action={
                <Button asChild variant="secondary">
                  <Link href={FEED_PATH}>Browse RFQ Marketplace</Link>
                </Button>
              }
            />
          ) : filters.hidden ? (
            <EmptyState
              headingLevel={2}
              title="No hidden RFQs"
              description="RFQs your company marks as not interested appear here, where you can undo it."
            />
          ) : accountPending === "registration" && mode === "feed" ? (
            <EmptyState
              headingLevel={2}
              title="No RFQs to show until you finish registration"
              description="Open RFQs are shown once your company has finished registration. RFQs a buyer invites you to appear here meanwhile."
              action={
                <Button asChild variant="secondary">
                  <Link href={ONBOARDING_PATH}>Finish registration</Link>
                </Button>
              }
            />
          ) : filters.view === "matching" ? (
            <EmptyState
              headingLevel={2}
              title="No RFQs match your categories right now"
              description="New RFQs in your main categories appear here. All Open shows every open RFQ you can see."
              action={
                <Button variant="secondary" onClick={onShowAll}>
                  Show All Open RFQs
                </Button>
              }
            />
          ) : (
            <EmptyState
              headingLevel={2}
              title="No open RFQs right now"
              description="Open RFQs you can see appear here as buyers publish them."
            />
          )}
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-4" aria-label={mode === "saved" ? "Saved RFQs" : "RFQs"}>
            {load.items.map((r) => (
              <li key={r.id} data-testid="rfq-feed-item" data-rfq-id={r.id}>
                <RfqOpportunityCard
                  rfq={r}
                  href={rfqHref(r.id)}
                  {...(canQuote ? { quoteHref: composerHref(r.id) } : {})}
                  {...(canViewQuotations ? { quotationHref } : {})}
                  verificationHref={VERIFICATION_PATH}
                  headingLevel={2}
                  linkComponent={Link}
                  savePending={pending.has(r.id)}
                  {...(canWrite
                    ? {
                        onToggleSave: (v: boolean) => void toggleSave(r, v),
                        ...(r.dismissed ? {} : { onDismiss: () => void dismiss(r) }),
                        ...(feedRules && r.dismissed ? { onRestore: () => void restore(r) } : {}),
                      }
                    : {})}
                />
              </li>
            ))}
          </ul>
          {cursors.length > 1 || load.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!load.nextCursor}
              onPrev={() => {
                setLoad({ state: "loading" });
                setCursors((c) => c.slice(0, -1));
              }}
              onNext={() => {
                const nc = load.nextCursor;
                if (!nc) return;
                setLoad({ state: "loading" });
                setCursors((c) => [...c, nc]);
              }}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * A11Y-04 (M3 accessibility review): Not Interested unmounts its own button. Focus moves to Undo on the collapsed card
 * when it has one (FF_RFQ_FEED_RULES), else to the next card's title link (or the previous one), else the notice.
 */
function focusAfterDismiss(id: string, undo: boolean): void {
  focusAfter(() => {
    const items = [
      ...document.querySelectorAll<HTMLElement>('[data-testid="rfq-feed-item"]'),
    ].filter(isShown);
    const at = items.findIndex((el) => el.dataset.rfqId === id);
    if (undo) {
      const restore = items[at]?.querySelector<HTMLElement>("button");
      if (restore) return restore;
    }
    const title = (el: HTMLElement | undefined) =>
      el?.querySelector<HTMLElement>("article :is(h2,h3,h4) a") ?? null;
    for (const el of [...items.slice(at + 1), ...items.slice(0, Math.max(at, 0)).reverse()]) {
      const t = title(el);
      if (t) return t;
    }
    return document.querySelector<HTMLElement>('[data-testid="rfq-feed-notice"]');
  });
}

/** An action failure in words: the server's 403 reason (e.g. suspended), a vanished RFQ, or the shared copy. */
function actionFailure(f: ApiFailure, what: string): string {
  if (f.status === 404)
    return "This RFQ is no longer open to your company. Reload to see the current list.";
  if (f.status === 403 && f.message) return f.message;
  return describeFailure(f, what);
}
