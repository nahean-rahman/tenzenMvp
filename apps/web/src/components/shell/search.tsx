"use client";
import { Clock, Search } from "lucide-react";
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
import { Button, Dialog, IconButton, Switch, cn } from "@tenzen/ui";
import { addRecent, loadRecent, saveRecent, searchHref, type SearchScope } from "./recent-searches";
import { readSlashPref, searchShortcut, setSlashPref, useSlashPref } from "./shortcuts";

interface SearchApi {
  openSearch: (scope?: SearchScope) => void;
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
 * Recent searches are kept in this browser's localStorage only.
 */
export function SearchProvider({
  action = "/search",
  children,
}: {
  /** Where the query goes (marketplace: /search). */
  action?: string;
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

  const api = useMemo(() => ({ openSearch }), [openSearch]);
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
            scope={scope}
            onScope={setScope}
            onDone={() => setOpen(false)}
          />
        ) : null}
      </Dialog>
    </SearchContext.Provider>
  );
}

function SearchPanel({
  action,
  scope,
  onScope,
  onDone,
}: {
  action: string;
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
 */
export function HeaderSearchForm({ action = "/search" }: { action?: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<SearchScope>("products");
  const { openSearch } = useGlobalSearch();
  return (
    <form
      role="search"
      action={action}
      method="get"
      onSubmit={(e) => {
        e.preventDefault();
        const clean = q.trim();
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
        id="tz-header-q"
        name="q"
        type="search"
        autoComplete="off"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search products, suppliers or categories"
        className="t-body min-w-0 flex-1 bg-transparent px-3 text-ink placeholder:text-ink-muted focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
      />
      <button
        type="submit"
        aria-label="Search"
        className="inline-flex w-11 shrink-0 items-center justify-center rounded-r-md text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
      >
        <Search aria-hidden="true" size={18} />
      </button>
    </form>
  );
}
