"use client";
import { ChevronDown, Menu, PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import Link from "@/components/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type Ref,
} from "react";
import { Button, Dialog, Drawer, IconButton, Tooltip, cn } from "@tenzen/ui";
import { NavIconGlyph } from "./icons";
import { activeHref, type NavGroup } from "./nav-config";
import { readSlashPref, searchShortcut } from "./shortcuts";

const COLLAPSE_KEY = "tz.sidebarCollapsed";
const COLLAPSE_EVENT = "tz:sidebar";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}
function subscribeCollapsed(cb: () => void): () => void {
  window.addEventListener("storage", cb);
  window.addEventListener(COLLAPSE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(COLLAPSE_EVENT, cb);
  };
}

/**
 * Portal / console sidebar (spec 03): charcoal, grouped, orange active indicator, collapsible (remembered in this
 * browser). Hidden below 768px, where PortalNavDrawer takes over.
 */
export function Sidebar({ groups, appLabel }: { groups: NavGroup[]; appLabel: string }) {
  const pathname = usePathname();
  // Remembered per browser; the server (and first paint) always renders the expanded sidebar.
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const current = activeHref(groups, pathname);
  const navId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(scrollRef, [groups, collapsed]);

  const toggle = () => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? "0" : "1");
    } catch {
      /* storage unavailable: the toggle still works for this page view */
    }
    window.dispatchEvent(new Event(COLLAPSE_EVENT));
  };

  return (
    <nav
      aria-label={`${appLabel} navigation`}
      data-testid="portal-sidebar"
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(
        "sticky top-16 flex h-[calc(100dvh-64px)] shrink-0 flex-col bg-night text-on-night max-md:hidden",
        collapsed ? "w-[72px]" : "w-(--layout-sidebar-width)",
      )}
    >
      {/*
       * A11Y-M6-06: the bottom padding (pb-6) is a strip of its own below the scroll area; the "more below" hint sits
       * in that strip only, so it never covers the last visible label.
       */}
      <div className="relative min-h-0 flex-1 pb-6">
        <div
          ref={scrollRef}
          className="h-full overflow-y-auto px-3 pt-4"
          data-testid="sidebar-scroll"
        >
          {/* UX-M6-6: one wrapper around every group, so useMoreBelow sees the whole list grow or shrink. */}
          <div data-testid="sidebar-groups">
            {groups.map((g, gi) => (
              <div key={g.label} className="mb-4">
                {/*
                 * A11Y-09: group titles are list labels, not headings, so the page's h1 is the first heading (the
                 * sidebar precedes <main>). Each list is named by its title.
                 */}
                <p
                  id={`${navId}-g${gi}`}
                  className={cn(
                    "t-label-caps px-3 pb-1 text-on-night-muted uppercase",
                    collapsed && "sr-only",
                  )}
                >
                  {g.label}
                </p>
                <ul aria-labelledby={`${navId}-g${gi}`} className="flex flex-col gap-0.5">
                  {g.items.map((it) => {
                    const active = current === it.href;
                    const link = (
                      <Link
                        href={it.href}
                        aria-current={active ? "page" : undefined}
                        aria-label={collapsed ? it.label : undefined}
                        className={cn(
                          "relative flex min-h-10 items-center gap-3 rounded-md px-3 t-body",
                          "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                          collapsed && "justify-center px-0",
                          active
                            ? "bg-night-active font-semibold text-on-night"
                            : "text-on-night hover:bg-night-raised",
                        )}
                      >
                        {active ? (
                          <span
                            aria-hidden="true"
                            data-testid="nav-active-indicator"
                            className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-pill bg-brand-orange"
                          />
                        ) : null}
                        <NavIconGlyph name={it.icon} />
                        {collapsed ? null : <span className="truncate">{it.label}</span>}
                      </Link>
                    );
                    return (
                      <li key={it.href}>
                        {collapsed ? (
                          <Tooltip content={it.label} side="right">
                            {link}
                          </Tooltip>
                        ) : (
                          link
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
        {more ? (
          // UX-13: more items below the fold (the admin sidebar at 1280×900). Decorative: the links stay in the Tab order
          // and screen readers list them all; scrolling or tabbing to the end removes the hint.
          <div
            aria-hidden="true"
            data-testid="sidebar-more"
            className="pointer-events-none absolute inset-x-0 bottom-0 flex h-6 items-center justify-center border-t border-night-active bg-night text-on-night-muted"
          >
            <ChevronDown size={18} />
          </div>
        ) : null}
      </div>
      <div className="border-t border-night-active p-3">
        <button
          type="button"
          onClick={toggle}
          // A toggle with one static name; the state is aria-pressed (A11Y-14). The sidebar itself never hides,
          // so aria-expanded would misdescribe it. The visible "Collapse" text is part of the name (WCAG 2.5.3).
          aria-pressed={collapsed}
          aria-label="Collapse sidebar"
          data-testid="sidebar-toggle"
          className={cn(
            "t-body flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-on-night-muted hover:bg-night-raised hover:text-on-night",
            "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
            collapsed && "justify-center px-0",
          )}
        >
          {collapsed ? (
            <PanelLeftOpen aria-hidden="true" size={20} />
          ) : (
            <>
              <PanelLeftClose aria-hidden="true" size={20} />
              Collapse
            </>
          )}
        </button>
      </div>
    </nav>
  );
}

/** Below 768px the sidebar opens as a drawer from the hamburger (spec 03 Mobile). */
export function PortalNavDrawer({ groups, appLabel }: { groups: NavGroup[]; appLabel: string }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const current = activeHref(groups, pathname);
  const closeOnLink = (e: MouseEvent) => {
    if ((e.target as Element).closest("a")) setOpen(false);
  };
  return (
    <>
      <IconButton
        label="Open navigation"
        icon={<Menu size={22} />}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="md:hidden"
        data-testid="portal-menu-open"
      />
      <Drawer open={open} onOpenChange={setOpen} title={`${appLabel} menu`}>
        <nav
          aria-label={`${appLabel} navigation`}
          data-testid="portal-drawer-nav"
          onClickCapture={closeOnLink}
        >
          {groups.map((g) => (
            <div key={g.label} className="mb-4">
              <h3 className="t-label-caps px-2 pb-1 text-ink-muted uppercase">{g.label}</h3>
              <ul className="flex flex-col">
                {g.items.map((it) => {
                  const active = current === it.href;
                  return (
                    <li key={it.href}>
                      <Link
                        href={it.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "t-body flex min-h-11 items-center gap-3 rounded-md border-l-[3px] px-2 text-ink",
                          "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                          active
                            ? "border-brand-orange bg-orange-tint-100 font-semibold"
                            : "border-transparent hover:bg-neutral-100",
                        )}
                      >
                        <NavIconGlyph name={it.icon} />
                        {it.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </Drawer>
    </>
  );
}

/**
 * App-scoped search in the portal top bar (spec 03). Inline GET form from 768px; an icon that opens the same form
 * in a full-screen dialog below. Ctrl/Cmd+K (and "/", unless turned off) focuses it when `slashFocus` is set (consoles without the marketplace overlay).
 */
export function PortalSearch({
  action,
  param,
  placeholder,
  scope,
  slashFocus,
}: {
  action: string;
  param: string;
  placeholder: string;
  scope: string;
  slashFocus?: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const id = useId();

  useEffect(() => {
    if (!slashFocus) return;
    const onKey = (e: KeyboardEvent) => {
      // Ctrl/Cmd+K always; "/" only outside text fields and while the user keeps it on (A11Y-05).
      if (!searchShortcut(e, readSlashPref())) return;
      e.preventDefault();
      if (window.matchMedia("(min-width: 768px)").matches) inputRef.current?.focus();
      else setMobileOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slashFocus]);

  const submit = (value: string) => {
    const q = value.trim();
    if (!q) return false;
    setMobileOpen(false);
    router.push(`${action}?${new URLSearchParams({ [param]: q }).toString()}`);
    return true;
  };

  const form = (inputId: string, ref?: Ref<HTMLInputElement>) => (
    <form
      role="search"
      aria-label={scope}
      action={action}
      method="get"
      onSubmit={(e) => {
        e.preventDefault();
        const value = new FormData(e.currentTarget).get(param);
        submit(typeof value === "string" ? value : "");
      }}
      className="relative flex w-full min-w-0"
    >
      <Search
        aria-hidden="true"
        size={18}
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted"
      />
      <label htmlFor={inputId} className="sr-only">
        {scope}
      </label>
      <input
        ref={ref}
        id={inputId}
        name={param}
        type="search"
        autoComplete="off"
        placeholder={placeholder}
        className="t-body block h-10 w-full min-w-0 rounded-md border border-ink-subtle bg-surface-raised pr-3 pl-10 text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:h-11 max-md:text-[16px]"
      />
    </form>
  );

  return (
    <>
      <div className="flex max-w-xl min-w-0 flex-1 max-md:hidden" data-testid="portal-search">
        {form(`${id}-d`, inputRef)}
      </div>
      <IconButton
        label={scope}
        icon={<Search size={20} />}
        onClick={() => setMobileOpen(true)}
        className="md:hidden"
      />
      <Dialog
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        title={scope}
        size="sm"
        initialFocus={() => document.getElementById(`${id}-m`)}
      >
        <div className="flex flex-col gap-3">
          {form(`${id}-m`)}
          <Button
            variant="primary"
            onClick={() => {
              const el = document.getElementById(`${id}-m`) as HTMLInputElement | null;
              submit(el?.value ?? "");
            }}
          >
            Search
          </Button>
        </div>
      </Dialog>
    </>
  );
}

/** True while the scroll box has content below its visible end (UX-13 scroll hint). */
function useMoreBelow(ref: { current: HTMLElement | null }, deps: readonly unknown[]): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    // UX-M6-6: the scroll box's only child wraps every group, so this sees the whole list change height.
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return more;
}
