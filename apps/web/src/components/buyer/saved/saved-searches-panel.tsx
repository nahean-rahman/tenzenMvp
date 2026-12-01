"use client";
import { BellRing, Plus, Search } from "lucide-react";
import Link from "@/components/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import {
  Badge,
  Button,
  Card,
  Chip,
  ConfirmDialog,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Switch,
  VisuallyHidden,
  useToast,
  type Column,
} from "@tenzen/ui";
import {
  deleteSavedSearch,
  describeFailure,
  listSavedSearches,
  updateSavedSearch,
  type ApiFailure,
  type SavedSearch,
  type SavedSearchKind,
} from "../api";
import { PanelLoadFailure, PanelSkeleton, SessionExpired } from "../states";
import { focusItemSoon } from "./focus";
import { alertsAvailable, savedSearchChips, savedSearchHref } from "./saved-search-view";

const LIMIT = 100;
const NEXT = "/buyer/saved?tab=searches";

interface ListState {
  items: SavedSearch[];
  nextCursor: string | null;
}
type Load =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; searches: ListState; sets: ListState };

/**
 * SAVE-06 `markSeen` for "Run" / "Apply": sent as a keepalive request so it completes while the browser moves to the
 * results (the link itself navigates; modifier clicks open a new tab and still mark the search seen).
 */
function markSeen(id: string) {
  try {
    void fetch(`/api/v1/me/saved-searches/${encodeURIComponent(id)}`, {
      method: "PATCH",
      credentials: "same-origin",
      keepalive: true,
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ markSeen: true }),
    }).catch(() => undefined);
  } catch {
    /* marking seen is best effort; the search still opens */
  }
}

function Chips({ s, categoryNames }: { s: SavedSearch; categoryNames: Record<string, string> }) {
  const chips = savedSearchChips(s.query, categoryNames);
  if (!chips.length) return <span className="t-small text-ink-muted">No filters</span>;
  return (
    <ul className="flex flex-wrap items-center gap-1" aria-label={`Filters of ${s.name}`}>
      {chips.map((c) => (
        <li key={c.key}>
          <Chip>{c.label}</Chip>
        </li>
      ))}
    </ul>
  );
}

function RenameForm({
  search,
  inputRef,
  onCancel,
  onRenamed,
  onSessionEnded,
}: {
  search: SavedSearch;
  inputRef: RefObject<HTMLInputElement | null>;
  onCancel: () => void;
  onRenamed: (s: SavedSearch) => void;
  onSessionEnded: () => void;
}) {
  const [name, setName] = useState(search.name);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) {
      setError("Enter a name.");
      inputRef.current?.focus();
      return;
    }
    if (clean.length > 80) {
      setError("Use 80 characters or fewer.");
      inputRef.current?.focus();
      return;
    }
    if (clean === search.name) {
      onCancel();
      return;
    }
    setBusy(true);
    setFailure(null);
    const r = await updateSavedSearch(search.id, { name: clean });
    setBusy(false);
    if (r.ok) {
      onRenamed(r.data);
      return;
    }
    if (r.status === 401) {
      onSessionEnded();
      onCancel();
      return;
    }
    const issue = r.issues.find((i) => i.path === "name");
    if (r.status === 422 && issue) {
      setError(issue.message);
      inputRef.current?.focus();
      return;
    }
    setFailure(describeFailure(r, "rename"));
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      noValidate
      className="flex flex-col gap-4"
      data-testid="rename-form"
    >
      {failure ? <InlineAlert tone="error">{failure}</InlineAlert> : null}
      <FormField label="Name" required error={error} hint="Up to 80 characters.">
        <Input
          ref={inputRef}
          value={name}
          maxLength={120}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          data-testid="rename-input"
        />
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" loading={busy} data-testid="rename-save">
          Save Name
        </Button>
      </div>
    </form>
  );
}

function RenameDialog({
  search,
  onOpenChange,
  onRenamed,
  onSessionEnded,
}: {
  search: SavedSearch | null;
  onOpenChange: (open: boolean) => void;
  onRenamed: (s: SavedSearch) => void;
  onSessionEnded: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      open={search !== null}
      onOpenChange={onOpenChange}
      size="sm"
      mobileSheet="auto"
      title={search?.kind === "filter_set" ? "Rename filter set" : "Rename saved search"}
      description={search ? `Current name: ${search.name}` : undefined}
      initialFocus={() => inputRef.current}
    >
      {search ? (
        <RenameForm
          key={search.id}
          search={search}
          inputRef={inputRef}
          onCancel={() => onOpenChange(false)}
          onRenamed={onRenamed}
          onSessionEnded={onSessionEnded}
        />
      ) : null}
    </Dialog>
  );
}

/**
 * WF-013 saved searches and filter sets (`/buyer/saved?tab=searches`, D-10 behind FF_SAVED_SEARCHES, BR-DISC-17
 * proposed): SAVE-04 lists both kinds; "Run" / "Apply" opens the stored query in `/search` and marks the new matches
 * seen (SAVE-06 `markSeen`); rename and the alert switch (product searches only) are SAVE-06; delete asks first and
 * is SAVE-07. The alert notification links here with `search=<id>`: that row is scrolled to, focused and marked.
 */
export function SavedSearchesPanel({
  categoryNames,
  readOnly,
  highlightId,
}: {
  categoryNames: Record<string, string>;
  readOnly: boolean;
  /** `search=<id>` from the alert notification link. */
  highlightId: string | null;
}) {
  const { toast } = useToast();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [renaming, setRenaming] = useState<SavedSearch | null>(null);
  const [deleting, setDeleting] = useState<SavedSearch | null>(null);
  const [alertBusy, setAlertBusy] = useState<ReadonlySet<string>>(new Set());
  const [more, setMore] = useState<{ kind: SavedSearchKind; failure: ApiFailure | null } | null>(
    null,
  );
  const [sessionEnded, setSessionEnded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const highlighted = useRef(false);
  const seq = useRef(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  /** SAVE-04 for both kinds (the caller shows the skeleton first when retrying). */
  const fetchAll = useCallback(() => {
    const n = ++seq.current;
    return Promise.all([
      listSavedSearches({ kind: "search", limit: LIMIT }),
      listSavedSearches({ kind: "filter_set", limit: LIMIT }),
    ]).then(([a, b]) => {
      if (n !== seq.current) return;
      if (!a.ok) setLoad({ state: "error", failure: a });
      else if (!b.ok) setLoad({ state: "error", failure: b });
      else setLoad({ state: "ready", searches: a.data, sets: b.data });
    });
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Focus after a delete, a rename, or "Load more".
  useEffect(() => {
    const target = focusNext.current;
    if (!target || load.state !== "ready") return;
    focusNext.current = null;
    focusItemSoon(rootRef.current, target);
  });

  const deepLink =
    load.state === "ready" && highlightId
      ? ([...load.searches.items, ...load.sets.items].find((s) => s.id === highlightId) ?? null)
      : null;

  // The alert deep link: scroll the saved search into view and focus it once.
  useEffect(() => {
    if (highlighted.current || load.state !== "ready" || !highlightId) return;
    highlighted.current = true;
    if (!deepLink) return;
    const el = [
      ...(rootRef.current?.querySelectorAll<HTMLElement>(`[data-search-title="${highlightId}"]`) ??
        []),
    ].find((e) => e.getClientRects().length > 0);
    el?.scrollIntoView({ block: "center" });
    el?.focus({ preventScroll: true });
  }, [load, highlightId, deepLink]);

  const replace = (s: SavedSearch) => {
    const now = loadRef.current;
    if (now.state !== "ready") return;
    const swap = (l: ListState) => ({ ...l, items: l.items.map((x) => (x.id === s.id ? s : x)) });
    setLoad({ ...now, searches: swap(now.searches), sets: swap(now.sets) });
  };

  const fail = (r: ApiFailure, title: string, what: string) => {
    if (r.status === 401) setSessionEnded(true);
    toast({ tone: "error", title, description: describeFailure(r, what) });
  };

  const toggleAlerts = async (s: SavedSearch, on: boolean) => {
    if (alertBusy.has(s.id)) return;
    setAlertBusy((p) => new Set(p).add(s.id));
    replace({ ...s, alertsEnabled: on });
    const r = await updateSavedSearch(s.id, { alertsEnabled: on });
    setAlertBusy((p) => {
      const x = new Set(p);
      x.delete(s.id);
      return x;
    });
    if (r.ok) {
      replace(r.data);
      toast({
        tone: "success",
        title: on ? `Alerts on for “${s.name}”` : `Alerts off for “${s.name}”`,
        description: on
          ? "We'll tell you when new products match. Choose email or in-app in your notification settings."
          : undefined,
      });
      return;
    }
    replace(s);
    if (r.status === 404) {
      toast({
        tone: "warning",
        title: `“${s.name}” no longer exists`,
        description: "The list was reloaded.",
      });
      void fetchAll();
      return;
    }
    fail(r, `We couldn't change alerts for “${s.name}”`, "save");
  };

  const confirmDelete = async () => {
    const s = deleting;
    if (!s) return;
    const r = await deleteSavedSearch(s.id);
    if (!r.ok && r.status !== 404) {
      if (r.status === 401) {
        setSessionEnded(true);
        setDeleting(null);
        return;
      }
      // ConfirmDialog keeps itself open and shows this message.
      throw new Error(describeFailure(r, "delete"));
    }
    const now = loadRef.current;
    setDeleting(null);
    if (now.state !== "ready") return;
    const key = s.kind === "filter_set" ? "sets" : "searches";
    const list = now[key];
    const index = list.items.findIndex((x) => x.id === s.id);
    const items = list.items.filter((x) => x.id !== s.id);
    const neighbour = items[index] ?? items[index - 1];
    focusNext.current = neighbour ? neighbour.id : `empty-${key}`;
    setLoad({ ...now, [key]: { ...list, items } });
    toast({ tone: "success", title: `Deleted “${s.name}”` });
  };

  const loadMore = async (kind: SavedSearchKind) => {
    const now = loadRef.current;
    if (now.state !== "ready") return;
    const key = kind === "filter_set" ? "sets" : "searches";
    const cursor = now[key].nextCursor;
    if (!cursor) return;
    setMore({ kind, failure: null });
    const r = await listSavedSearches({ kind, cursor, limit: LIMIT });
    if (!r.ok) {
      if (r.status === 401) setSessionEnded(true);
      setMore({ kind, failure: r });
      return;
    }
    setMore(null);
    const cur = loadRef.current;
    if (cur.state !== "ready") return;
    const known = new Set(cur[key].items.map((x) => x.id));
    const fresh = r.data.items.filter((x) => !known.has(x.id));
    focusNext.current = fresh[0]?.id ?? null;
    setLoad({
      ...cur,
      [key]: { items: [...cur[key].items, ...fresh], nextCursor: r.data.nextCursor },
    });
  };

  if (load.state === "loading")
    return <PanelSkeleton label="Loading your saved searches" cards={2} />;
  if (load.state === "error") {
    return (
      <PanelLoadFailure
        failure={load.failure}
        onRetry={() => {
          setLoad({ state: "loading" });
          void fetchAll();
        }}
        resource="your saved searches"
        next={NEXT}
      />
    );
  }

  const runLink = (s: SavedSearch, label: "Run" | "Apply") => (
    <Button asChild variant="secondary" size="sm">
      <Link
        href={savedSearchHref(s.query)}
        onClick={() => {
          if (!readOnly) markSeen(s.id);
        }}
        data-testid="saved-search-run"
      >
        {label}
        <VisuallyHidden> {s.name}</VisuallyHidden>
      </Link>
    </Button>
  );

  const manageButtons = (s: SavedSearch) =>
    readOnly ? null : (
      <>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setRenaming(s)}
          data-testid="saved-search-rename"
        >
          Rename
          <VisuallyHidden> {s.name}</VisuallyHidden>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setDeleting(s)}
          data-testid="saved-search-delete"
        >
          Delete
          <VisuallyHidden> {s.name}</VisuallyHidden>
        </Button>
      </>
    );

  const title = (s: SavedSearch) => (
    <div className="flex min-w-0 flex-col gap-1" data-item-id={s.id}>
      <span
        tabIndex={-1}
        data-search-title={s.id}
        data-focus-target
        className="t-body-strong rounded-sm text-ink outline-none [overflow-wrap:anywhere] focus-visible:shadow-focus"
      >
        {s.name}
      </span>
      <span className="t-small text-ink-muted [overflow-wrap:anywhere]">
        {s.query.type === "suppliers" ? "Suppliers" : "Products"}
        {s.query.q ? ` · “${s.query.q}”` : ""}
      </span>
      {deepLink?.id === s.id ? (
        <span>
          <Badge tone="info" data-testid="saved-search-highlight">
            From your alert
          </Badge>
        </span>
      ) : null}
    </div>
  );

  const columns: Column<SavedSearch>[] = [
    { id: "search", header: "Search", mobile: "title", hideable: false, cell: title },
    {
      id: "filters",
      header: "Filters",
      mobile: "field",
      cell: (s) => <Chips s={s} categoryNames={categoryNames} />,
    },
    {
      id: "alerts",
      header: "Alerts",
      mobile: "field",
      cell: (s) =>
        !alertsAvailable(s) ? (
          <span className="t-small text-ink-muted">Product searches only</span>
        ) : readOnly ? (
          <span className="t-small">{s.alertsEnabled ? "On" : "Off"}</span>
        ) : (
          <span data-testid="saved-search-alerts" data-search-id={s.id}>
            <Switch
              label={
                <>
                  Daily alerts<VisuallyHidden> for {s.name}</VisuallyHidden>
                </>
              }
              checked={s.alertsEnabled}
              disabled={alertBusy.has(s.id)}
              onCheckedChange={(on) => void toggleAlerts(s, on)}
            />
          </span>
        ),
    },
    {
      id: "new",
      header: "New Matches",
      mobile: "status",
      cell: (s) => (
        <Badge
          tone={s.newMatchCount > 0 ? "info" : "neutral"}
          data-testid="saved-search-new"
          data-search-id={s.id}
        >
          {s.newMatchCount.toLocaleString("en-US")} new
        </Badge>
      ),
    },
    {
      id: "lastRun",
      header: "Last Run",
      mobile: "field",
      cell: (s) =>
        s.lastSeenAt ? (
          <DateText value={s.lastSeenAt} className="tabular-nums" />
        ) : (
          <span className="text-ink-muted">Not run yet</span>
        ),
    },
  ];

  const { searches, sets } = load;
  const missingDeepLink = highlightId !== null && !deepLink;

  return (
    <div ref={rootRef} className="flex flex-col gap-6" data-testid="saved-searches">
      {sessionEnded ? <SessionExpired next={NEXT} /> : null}
      {missingDeepLink ? (
        <div data-testid="saved-search-missing">
          <InlineAlert tone="warning" title="This saved search is no longer available">
            It may have been deleted. Your other saved searches are below.
          </InlineAlert>
        </div>
      ) : null}

      <section aria-labelledby="saved-searches-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 id="saved-searches-heading" className="t-h3 text-ink">
              Saved Searches
            </h2>
            <p className="t-body text-ink-muted">
              Run a search again in one click. Turn on alerts to hear about newly listed products.
            </p>
          </div>
          <Button asChild variant="primary">
            <Link href="/search?type=products" data-testid="saved-search-new-link">
              <Plus aria-hidden="true" size={16} />
              New Saved Search
            </Link>
          </Button>
        </div>
        {searches.items.length === 0 ? (
          <div
            tabIndex={-1}
            data-focus-empty
            data-item-id="empty-searches"
            className="rounded-lg outline-none focus-visible:shadow-focus"
          >
            <EmptyState
              icon={<Search size={24} />}
              title="No saved searches yet"
              description="Search for products or suppliers, then choose Save This Search to run it again later."
            />
          </div>
        ) : (
          <DataTable
            label="Saved searches"
            columns={columns}
            rows={searches.items}
            getRowId={(s) => s.id}
            getRowLabel={(s) => s.name}
            manualSort
            columnToggle={false}
            mobileFieldLimit={3}
            tableFrom="4xl"
            rowActions={(s) => (
              <div
                className="flex flex-wrap items-center justify-end gap-1"
                data-testid="saved-search-row"
                data-search-id={s.id}
              >
                {runLink(s, "Run")}
                {manageButtons(s)}
              </div>
            )}
          />
        )}
        {more?.kind === "search" && more.failure && more.failure.status !== 401 ? (
          <InlineAlert tone="error" title="We couldn't load more saved searches">
            {describeFailure(more.failure, "load")}
          </InlineAlert>
        ) : null}
        {searches.nextCursor ? (
          <div className="flex justify-center">
            <Button
              variant="outline"
              loading={more?.kind === "search" && !more.failure}
              onClick={() => void loadMore("search")}
            >
              Load More Saved Searches
            </Button>
          </div>
        ) : null}
      </section>

      <Card className="flex flex-col gap-4">
        <section
          aria-labelledby="filter-sets-heading"
          className="flex flex-col gap-4"
          data-testid="filter-sets"
        >
          <div>
            <h2 id="filter-sets-heading" className="t-h3 text-ink">
              Saved Filter Sets
            </h2>
            <p className="t-body text-ink-muted">
              Reusable filter combinations you can apply to any search.
            </p>
          </div>
          {sets.items.length === 0 ? (
            <div className="flex flex-col items-start gap-3" data-testid="filter-sets-empty">
              <p
                tabIndex={-1}
                data-focus-empty
                data-item-id="empty-sets"
                className="t-body rounded-sm text-ink-muted outline-none focus-visible:shadow-focus"
              >
                No saved filter sets yet. Filter a search, choose Save This Search, then save it as
                a filter set.
              </p>
              {/* Spec 10: an empty state offers one next step (review R-2 / UX-8). */}
              <Button asChild variant="outline" size="sm">
                <Link href="/search?type=products" data-testid="filter-sets-empty-cta">
                  Filter Products
                </Link>
              </Button>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-6 md:grid-cols-2" aria-label="Saved filter sets">
              {sets.items.map((s) => (
                <li
                  key={s.id}
                  className={`flex min-w-0 flex-col gap-2 rounded-lg border p-4 ${
                    deepLink?.id === s.id ? "border-brand-orange" : "border-line"
                  }`}
                  data-testid="filter-set"
                  data-search-id={s.id}
                >
                  {title(s)}
                  <Chips s={s} categoryNames={categoryNames} />
                  <div className="flex flex-wrap items-center gap-1">
                    {runLink(s, "Apply")}
                    {manageButtons(s)}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {more?.kind === "filter_set" && more.failure && more.failure.status !== 401 ? (
            <InlineAlert tone="error" title="We couldn't load more filter sets">
              {describeFailure(more.failure, "load")}
            </InlineAlert>
          ) : null}
          {sets.nextCursor ? (
            <div className="flex justify-center">
              <Button
                variant="outline"
                loading={more?.kind === "filter_set" && !more.failure}
                onClick={() => void loadMore("filter_set")}
              >
                Load More Filter Sets
              </Button>
            </div>
          ) : null}
        </section>
      </Card>

      <p className="t-small flex items-start gap-2 text-ink-muted">
        <BellRing aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
        <span>
          Alerts are checked once a day. Choose email or in-app delivery in{" "}
          <Link
            href="/buyer/settings/notifications"
            className="rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          >
            notification settings
          </Link>
          .
        </span>
      </p>

      <RenameDialog
        search={renaming}
        onOpenChange={(o) => {
          if (!o) setRenaming(null);
        }}
        onRenamed={(s) => {
          replace(s);
          setRenaming(null);
          toast({ tone: "success", title: `Renamed to “${s.name}”` });
        }}
        onSessionEnded={() => setSessionEnded(true)}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        tone="danger"
        title={deleting ? `Delete “${deleting.name}”?` : "Delete saved search?"}
        description={
          deleting?.kind === "filter_set"
            ? "The filter set is removed from your account. This can't be undone."
            : "The saved search and its alerts are removed from your account. This can't be undone."
        }
        confirmLabel={deleting?.kind === "filter_set" ? "Delete Filter Set" : "Delete Search"}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
