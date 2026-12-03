"use client";
import { Building2, Clock, FolderTree, ImageOff, Search } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Button,
  Dialog,
  IconButton,
  Spinner,
  Switch,
  VerificationBadge,
  cn,
  formatCount,
  responsiveImage,
  type VerificationLevel,
} from "@tenzen/ui";
import {
  addRecent,
  categoriesWithProducts,
  loadRecent,
  saveRecent,
  searchHref,
  type SearchScope,
} from "./recent-searches";
import { readSlashPref, searchShortcut, setSlashPref, useSlashPref } from "./shortcuts";

interface SearchApi {
  openSearch: (scope?: SearchScope) => void;
  /** FF_SAVED_SEARCHES: results offer "Save this search". */
  saveSearch: boolean;
}
const SearchContext = createContext<SearchApi | null>(null);

export function useGlobalSearch(): SearchApi {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error("useGlobalSearch must be used inside <SearchProvider>");
  return ctx;
}

/**
 * WF-113 global search overlay. Ctrl/Cmd+K opens it from anywhere; "/" too, outside text fields, unless the user
 * turned that single-key shortcut off (A11Y-05, see shortcuts.ts). Esc closes, focus is trapped
 * while open and returns to the trigger. Full-screen below 768px (Dialog sheet). Submits to /search?q=&type=.
 * Typing shows SRCH-01 results (products, suppliers, categories; public records only, BR-DISC-05) with
 * "See all N results" and, while FF_SAVED_SEARCHES is on, "Save this search" (D-27, F-DISC-14).
 * Recent searches are kept in this browser's localStorage only.
 */
export function SearchProvider({
  action = "/search",
  saveSearch = false,
  children,
}: {
  /** Where the query goes (marketplace: /search). */
  action?: string;
  /** FF_SAVED_SEARCHES (CFG-01): offer "Save this search", which opens the dialog on the results page. */
  saveSearch?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<SearchScope>("products");

  const openSearch = useCallback((s?: SearchScope) => {
    if (s) setScope(s);
    setOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (!searchShortcut(e, readSlashPref())) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    // Marks the page as ready for the search shortcuts (keyboard tests wait for it).
    document.documentElement.dataset.searchReady = "";
    return () => {
      window.removeEventListener("keydown", onKey);
      delete document.documentElement.dataset.searchReady;
    };
  }, []);

  const api = useMemo(() => ({ openSearch, saveSearch }), [openSearch, saveSearch]);
  return (
    <SearchContext.Provider value={api}>
      {children}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Search Tenzen"
        size="md"
        className="md:top-24 md:translate-y-0"
        initialFocus={() => document.getElementById("tz-search-q")}
      >
        {open ? (
          <SearchPanel
            action={action}
            saveSearch={saveSearch}
            scope={scope}
            onScope={setScope}
            onDone={() => setOpen(false)}
          />
        ) : null}
      </Dialog>
    </SearchContext.Provider>
  );
}

/** SRCH-01 response (components/schemas/SearchSuggestions, the fields shown). */
interface Suggestions {
  q: string;
  products: {
    id: string;
    slug: string;
    name: string;
    thumbnailUrl: string | null;
    category: { name: string };
    supplierName: string;
  }[];
  suppliers: {
    id: string;
    slug: string;
    name: string;
    logoUrl: string | null;
    district: string | null;
    division: string | null;
    verificationLevel: string;
  }[];
  categories: { id: string; slug: string; name: string; path: string[]; productCount: number }[];
  terms: string[];
  totals: { products: number; suppliers: number };
}

type SuggestState =
  | { kind: "idle" }
  | { kind: "loading"; q: string }
  | { kind: "ready"; q: string; data: Suggestions }
  | { kind: "error"; q: string };

const PUBLIC_LEVELS: readonly string[] = ["verified", "verified_exporter", "audited"];

/** Debounced SRCH-01 (250 ms, 2+ characters); a newer keystroke cancels the older request. */
function useSuggestions(q: string): SuggestState {
  const [state, setState] = useState<SuggestState>({ kind: "idle" });
  useEffect(() => {
    const term = q.trim().replace(/\s+/g, " ").slice(0, 100);
    const ctl = new AbortController();
    const t = window.setTimeout(
      async () => {
        if (term.length < 2) {
          setState({ kind: "idle" });
          return;
        }
        setState({ kind: "loading", q: term });
        try {
          const p = new URLSearchParams({ q: term, scope: "all", limit: "5" });
          const res = await fetch(`/api/v1/search/suggest?${p.toString()}`, {
            signal: ctl.signal,
            headers: { accept: "application/json" },
          });
          if (!res.ok) throw new Error(String(res.status));
          const data = (await res.json()) as Suggestions;
          if (!ctl.signal.aborted) setState({ kind: "ready", q: term, data });
        } catch {
          if (!ctl.signal.aborted) setState({ kind: "error", q: term });
        }
      },
      term.length < 2 ? 0 : 250,
    );
    return () => {
      window.clearTimeout(t);
      ctl.abort();
    };
  }, [q]);
  return state;
}

function SearchPanel({
  action,
  saveSearch,
  scope,
  onScope,
  onDone,
}: {
  action: string;
  saveSearch: boolean;
  scope: SearchScope;
  onScope: (s: SearchScope) => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  // This panel only mounts in the browser (the dialog starts closed), so localStorage is readable here.
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const errorId = useId();
  const recentId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestions = useSuggestions(q);

  const go = (query: string) => {
    const clean = query.trim();
    if (!clean) {
      setError("Enter a product, supplier or category to search.");
      inputRef.current?.focus();
      return;
    }
    const next = addRecent(recent, clean);
    saveRecent(next);
    setRecent(next);
    onDone();
    router.push(searchHref(action, clean, scope));
  };

  const clearRecent = () => {
    saveRecent([]);
    setRecent([]);
    inputRef.current?.focus();
  };

  return (
    <div className="flex flex-col gap-5" data-testid="search-overlay">
      <form
        role="search"
        action={action}
        method="get"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          go(q);
        }}
        className="flex flex-col gap-3"
      >
        <fieldset className="flex flex-wrap items-center gap-2">
          <legend className="sr-only">Search in</legend>
          {(["products", "suppliers"] as const).map((s) => (
            <label
              key={s}
              className={cn(
                "t-body-strong inline-flex min-h-10 cursor-pointer items-center rounded-pill border px-4 max-md:min-h-11",
                "has-[:focus-visible]:shadow-focus",
                scope === s
                  ? "border-ink bg-ink text-on-night"
                  : "border-ink-subtle bg-surface-raised text-ink hover:border-ink-muted",
              )}
            >
              <input
                type="radio"
                name="type"
                value={s}
                checked={scope === s}
                onChange={() => onScope(s)}
                className="sr-only"
              />
              {s === "products" ? "Products" : "Suppliers"}
            </label>
          ))}
        </fieldset>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              size={18}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted"
            />
            <label htmlFor="tz-search-q" className="sr-only">
              Search {scope === "products" ? "products" : "suppliers"}
            </label>
            <input
              ref={inputRef}
              id="tz-search-q"
              name="q"
              type="search"
              autoComplete="off"
              enterKeyHint="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                if (error) setError(null);
              }}
              placeholder={
                scope === "products" ? "Search products or categories" : "Search suppliers"
              }
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              data-testid="search-overlay-input"
              className={cn(
                "block min-h-11 w-full rounded-md border bg-surface-raised pr-3 pl-10 text-[16px] leading-6 text-ink placeholder:text-ink-muted",
                "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                error ? "border-error" : "border-ink-subtle hover:border-ink-muted",
              )}
            />
          </div>
          <Button type="submit" variant="primary" className="min-h-11">
            Search
          </Button>
        </div>
        {error ? (
          <p id={errorId} role="alert" className="t-small text-error-strong">
            {error}
          </p>
        ) : null}
      </form>

      {suggestions.kind === "idle" ? null : (
        <OverlayResults
          state={suggestions}
          scope={scope}
          action={action}
          saveSearch={saveSearch}
          onFollow={(query) => {
            if (query) {
              const next = addRecent(recent, query);
              saveRecent(next);
              setRecent(next);
            }
            onDone();
          }}
        />
      )}

      <section aria-labelledby={recentId} className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 id={recentId} className="t-label-caps text-ink-muted uppercase">
            Recent searches
          </h3>
          {recent.length > 0 ? (
            <Button variant="link" size="sm" onClick={clearRecent}>
              Clear recent searches
            </Button>
          ) : null}
        </div>
        {recent.length === 0 ? (
          <p className="t-body text-ink-muted" data-testid="search-recent-empty">
            Your recent searches on this device appear here.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2" data-testid="search-recent">
            {recent.map((r) => (
              <li key={r}>
                <button
                  type="button"
                  onClick={() => go(r)}
                  className="t-body inline-flex min-h-10 items-center gap-2 rounded-pill border border-ink-subtle bg-surface px-3 text-ink hover:border-ink-muted focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:min-h-11"
                >
                  <Clock aria-hidden="true" size={14} className="text-ink-muted" />
                  {r}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ShortcutHelp />
    </div>
  );
}

const rowLink =
  "flex min-h-11 items-center gap-3 rounded-md px-2 py-1.5 text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";
const groupTitle = "t-label-caps px-2 text-ink-muted uppercase";
const oneLine = "overflow-hidden text-ellipsis whitespace-nowrap";

/** WF-113 results: products, suppliers and categories from SRCH-01, then "See all N results" for the scope. */
function OverlayResults({
  state,
  scope,
  action,
  saveSearch,
  onFollow,
}: {
  state: Exclude<SuggestState, { kind: "idle" }>;
  scope: SearchScope;
  action: string;
  saveSearch: boolean;
  /** A result link was followed: close the overlay (and remember the query for "See all"). */
  onFollow: (query?: string) => void;
}) {
  const data = state.kind === "ready" ? state.data : null;
  // UX-11: a category row must lead to results, so categories without a public product are not offered.
  const categories = data ? categoriesWithProducts(data.categories) : [];
  const total = data ? (scope === "suppliers" ? data.totals.suppliers : data.totals.products) : 0;
  const empty = !!data && !data.products.length && !data.suppliers.length && !categories.length;
  const status =
    state.kind === "loading"
      ? "Searching…"
      : state.kind === "error"
        ? "Suggestions aren't available right now."
        : empty
          ? `No matches for ${state.q}.`
          : `${formatCount(total)} ${scope} found for ${state.q}.`;
  const seeAll = searchHref(action, state.q, scope);
  return (
    <section
      aria-label="Search results"
      className="flex flex-col gap-4"
      data-testid="search-overlay-results"
      aria-busy={state.kind === "loading" || undefined}
    >
      <p role="status" className="sr-only">
        {status}
      </p>
      {state.kind === "loading" ? (
        <p className="t-body flex items-center gap-2 text-ink-muted" aria-hidden="true">
          <Spinner /> Searching…
        </p>
      ) : null}
      {state.kind === "error" ? (
        <p className="t-body text-ink-muted" data-testid="search-overlay-error">
          Suggestions aren&apos;t available right now. Press Enter to search.
        </p>
      ) : null}
      {empty ? (
        <p className="t-body text-ink-muted" data-testid="search-overlay-empty">
          No matches for “{state.q}”. Press Enter to search all {scope}, or try another spelling.
        </p>
      ) : null}
      {data && data.products.length ? (
        <div className="flex flex-col gap-1" data-testid="search-overlay-products">
          <h3 className={groupTitle}>Products</h3>
          <ul className="flex flex-col">
            {data.products.map((p) => (
              <li key={p.id}>
                <Link href={`/p/${p.slug}-${p.id}`} className={rowLink} onClick={() => onFollow()}>
                  <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-slate-teal-50 text-ink-muted">
                    {p.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- served by UPL-09, sizes vary
                      <img {...responsiveImage(p.thumbnailUrl, "40px")} alt="" className="size-full object-cover" />
                    ) : (
                      <ImageOff aria-hidden="true" size={16} />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className={cn("t-body-strong", oneLine)}>{p.name}</span>
                    <span className={cn("t-small text-ink-muted", oneLine)}>
                      {p.supplierName} · {p.category.name}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {data && data.suppliers.length ? (
        <div className="flex flex-col gap-1" data-testid="search-overlay-suppliers">
          <h3 className={groupTitle}>Suppliers</h3>
          <ul className="flex flex-col">
            {data.suppliers.map((s) => (
              <li key={s.id}>
                <Link href={`/s/${s.slug}-${s.id}`} className={rowLink} onClick={() => onFollow()}>
                  <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-slate-teal-50 text-ink-muted">
                    {s.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- served by UPL-09, sizes vary
                      <img {...responsiveImage(s.logoUrl, "40px")} alt="" className="size-full object-cover" />
                    ) : (
                      <Building2 aria-hidden="true" size={16} />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn("t-body-strong", oneLine)}>{s.name}</span>
                    {s.district || s.division ? (
                      <span className={cn("t-small text-ink-muted", oneLine)}>
                        {s.district ?? s.division}
                      </span>
                    ) : null}
                  </span>
                  {PUBLIC_LEVELS.includes(s.verificationLevel) ? (
                    <VerificationBadge
                      level={s.verificationLevel as VerificationLevel}
                      className="shrink-0"
                    />
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {categories.length ? (
        <div className="flex flex-col gap-1" data-testid="search-overlay-categories">
          <h3 className={groupTitle}>Categories</h3>
          <ul className="flex flex-col">
            {categories.map((c) => (
              <li key={c.id}>
                <Link
                  href={`${action}?${new URLSearchParams({ type: "products", category: c.slug }).toString()}`}
                  className={rowLink}
                  onClick={() => onFollow()}
                >
                  <FolderTree aria-hidden="true" size={16} className="shrink-0 text-ink-muted" />
                  <span className={cn("t-body min-w-0 flex-1", oneLine)}>{c.path.join(" › ")}</span>
                  <span className="t-small shrink-0 text-ink-muted">
                    {formatCount(c.productCount)}
                    <span className="sr-only"> products</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {data && total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <Button asChild variant="secondary" size="sm">
            <Link
              href={seeAll}
              onClick={() => onFollow(state.q)}
              data-testid="search-overlay-see-all"
            >
              See all {formatCount(total)} {total === 1 ? "result" : "results"}
            </Link>
          </Button>
          {saveSearch ? (
            <Button asChild variant="link" size="sm">
              <Link
                href={`${seeAll}&save=1`}
                onClick={() => onFollow(state.q)}
                data-testid="search-overlay-save"
              >
                Save this search
              </Link>
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

const kbd = "t-mono-id rounded-sm border border-line px-1";

/** Shortcut hint plus the switch that turns the single-key "/" shortcut off (WCAG 2.1.4, A11Y-05). */
function ShortcutHelp() {
  const slash = useSlashPref();
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <p className="t-small text-ink-muted">
        Press <kbd className={kbd}>Ctrl</kbd> + <kbd className={kbd}>K</kbd> (
        <kbd className={kbd}>⌘</kbd> + <kbd className={kbd}>K</kbd> on Mac)
        {slash ? (
          <>
            {" "}
            or <kbd className={kbd}>/</kbd>
          </>
        ) : null}{" "}
        anywhere to search. Press <kbd className={kbd}>Esc</kbd> to close.
      </p>
      <div data-testid="search-slash-toggle">
        <Switch
          label="Use / to open search"
          checked={slash}
          onCheckedChange={(v) => setSlashPref(v)}
        />
      </div>
    </div>
  );
}

/** Icon button (mobile header, portal top bar) that opens the overlay. */
export function SearchIconButton({ label = "Search" }: { label?: string }) {
  const { openSearch } = useGlobalSearch();
  return (
    <IconButton
      label={label}
      icon={<Search size={20} />}
      onClick={() => openSearch()}
      data-testid="search-open"
    />
  );
}

/**
 * Desktop header search (WF-110): a real GET form (works without JavaScript) with the Products | Suppliers scope.
 * Typing 2+ characters shows the WF-113 results (SRCH-01 products, suppliers, categories, "See all N", "Save this
 * search") in a popup under the field (review UX-7). Down Arrow moves into the results, Esc closes them and keeps
 * focus in the field, leaving the form closes them; Enter still searches.
 */
export function HeaderSearchForm({ action = "/search" }: { action?: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<SearchScope>("products");
  const [popup, setPopup] = useState(false);
  const { openSearch, saveSearch } = useGlobalSearch();
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const hintId = useId();
  const suggestions = useSuggestions(q);
  const show = popup && suggestions.kind !== "idle";

  // Returning focus to the field after Esc must not reopen the results (onFocus reopens them otherwise).
  const quietFocus = useRef(false);
  const close = (refocus: boolean) => {
    setPopup(false);
    if (refocus) {
      quietFocus.current = true;
      inputRef.current?.focus();
      quietFocus.current = false;
    }
  };
  const firstResult = () =>
    document.getElementById(panelId)?.querySelector<HTMLElement>("a[href], button:not([disabled])");

  return (
    <div
      ref={wrapRef}
      className="relative flex min-w-0 flex-1"
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) setPopup(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && popup) {
          e.preventDefault();
          e.stopPropagation();
          close(true);
        }
      }}
    >
      <form
        role="search"
        aria-label="Site search"
        action={action}
        method="get"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = q.trim();
          setPopup(false);
          if (!clean) {
            openSearch(scope);
            return;
          }
          saveRecent(addRecent(loadRecent(), clean));
          router.push(searchHref(action, clean, scope));
        }}
        className="flex h-10 min-w-0 flex-1 items-stretch rounded-md border border-ink-subtle bg-surface-raised hover:border-ink-muted"
        data-testid="header-search"
      >
        <label htmlFor="tz-header-scope" className="sr-only">
          Search in
        </label>
        <select
          id="tz-header-scope"
          name="type"
          value={scope}
          onChange={(e) => setScope(e.target.value as SearchScope)}
          className="t-body-strong shrink-0 cursor-pointer rounded-l-md border-r border-ink-subtle bg-surface px-2 text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          <option value="products">Products</option>
          <option value="suppliers">Suppliers</option>
        </select>
        <label htmlFor="tz-header-q" className="sr-only">
          Search {scope}
        </label>
        <input
          ref={inputRef}
          id="tz-header-q"
          name="q"
          type="search"
          autoComplete="off"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPopup(true);
          }}
          onFocus={() => {
            if (!quietFocus.current && q.trim().length >= 2) setPopup(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && show) {
              const first = firstResult();
              if (first) {
                e.preventDefault();
                first.focus();
              }
            }
          }}
          aria-controls={show ? panelId : undefined}
          aria-describedby={hintId}
          placeholder="Search products, suppliers or categories"
          className="t-body min-w-0 flex-1 bg-transparent px-3 text-ink placeholder:text-ink-muted focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        />
        <span id={hintId} className="sr-only">
          Results appear below as you type. Press Down Arrow to move to them.
        </span>
        <button
          type="submit"
          aria-label="Search"
          className="inline-flex w-11 shrink-0 items-center justify-center rounded-r-md text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          <Search aria-hidden="true" size={18} />
        </button>
      </form>
      {show ? (
        <div
          id={panelId}
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-[min(70vh,560px)] overflow-y-auto rounded-md border border-line bg-surface-raised p-3 shadow-raised"
          data-testid="header-search-popup"
        >
          <OverlayResults
            state={suggestions}
            scope={scope}
            action={action}
            saveSearch={saveSearch}
            onFollow={(query) => {
              if (query) saveRecent(addRecent(loadRecent(), query));
              setPopup(false);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
