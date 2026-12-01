"use client";
import { ArrowRight, ChevronDown, ChevronRight, LayoutGrid } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Button, cn } from "@tenzen/ui";
import type { CategoryNode } from "./types";

export const categoryHref = (top: CategoryNode, sub?: CategoryNode) =>
  sub ? `/c/${top.slug}/${sub.slug}` : `/c/${top.slug}`;

/**
 * WF-112 mega menu: a disclosure (button + panel), not an ARIA menu, so links stay plain links.
 * Data is the CAT-01 tree fetched on the server; `null` means the fetch failed.
 */
export function MegaMenu({ categories }: { categories: CategoryNode[] | null }) {
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const router = useRouter();

  const active = categories?.find((c) => c.id === activeId) ?? categories?.[0] ?? null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div
      ref={wrapRef}
      className="static"
      onBlur={(e) => {
        // Close when keyboard focus leaves the trigger + panel.
        if (open && wrapRef.current && !wrapRef.current.contains(e.relatedTarget as Node | null))
          setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        data-testid="mega-menu-trigger"
        className="t-body-strong inline-flex h-10 shrink-0 items-center gap-2 rounded-md px-3 text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent aria-expanded:bg-neutral-100"
      >
        <LayoutGrid aria-hidden="true" size={18} />
        Categories
        <ChevronDown
          aria-hidden="true"
          size={16}
          className={cn("transition-transform", open && "rotate-180")}
        />
      </button>
      <div
        id={panelId}
        hidden={!open}
        data-testid="mega-menu"
        className="absolute inset-x-0 top-full z-[60] border-y border-line bg-surface-raised shadow-raised"
      >
        <div className="mx-auto max-w-[1280px] px-4 py-6 md:px-8">
          {categories === null ? (
            <div role="alert" className="flex flex-col items-start gap-3 py-4">
              <p className="t-body-strong text-ink">We couldn&apos;t load categories.</p>
              <p className="t-body text-ink-muted">Check your connection, then try again.</p>
              <Button variant="outline" onClick={() => router.refresh()}>
                Try Again
              </Button>
            </div>
          ) : categories.length === 0 ? (
            <p className="t-body py-4 text-ink-muted">
              No categories are published yet. Browse all products instead.
            </p>
          ) : (
            <div className="grid grid-cols-[minmax(0,280px)_minmax(0,1fr)] gap-8">
              <nav aria-label="Categories">
                <ul className="flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto">
                  {categories.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={categoryHref(c)}
                        onMouseEnter={() => setActiveId(c.id)}
                        onFocus={() => setActiveId(c.id)}
                        onClick={() => setOpen(false)}
                        data-active={active?.id === c.id ? "" : undefined}
                        className={cn(
                          "t-body flex min-h-10 items-center justify-between gap-2 rounded-md px-3 text-ink",
                          "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                          active?.id === c.id
                            ? "bg-orange-tint-100 font-semibold"
                            : "hover:bg-neutral-100",
                        )}
                      >
                        <span className="truncate">{c.name}</span>
                        <ChevronRight aria-hidden="true" size={16} className="text-ink-muted" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
              {active ? (
                <section aria-labelledby={`${panelId}-h`} className="min-w-0">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <h2 id={`${panelId}-h`} className="t-h3 text-ink">
                      {active.name}
                    </h2>
                    <Link
                      href={categoryHref(active)}
                      onClick={() => setOpen(false)}
                      className="t-body-strong inline-flex min-h-10 items-center gap-1 rounded-sm text-brand-orange-ink hover:text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                    >
                      View {active.name}
                      <ArrowRight aria-hidden="true" size={16} />
                    </Link>
                  </div>
                  {active.children.length === 0 ? (
                    <p className="t-body text-ink-muted">This category has no subcategories yet.</p>
                  ) : (
                    <ul className="grid grid-cols-2 gap-x-6 gap-y-1 lg:grid-cols-3">
                      {active.children.map((s) => (
                        <li key={s.id}>
                          <Link
                            href={categoryHref(active, s)}
                            onClick={() => setOpen(false)}
                            className="t-body inline-flex min-h-10 items-center rounded-sm text-ink hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                          >
                            {s.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Spec 03 category strip under the desktop header (top-level categories, scrolls inside itself). When more
 * categories exist than fit, the clipped edge fades out and a "More categories" button scrolls the strip, so it is
 * clear the row continues (UX WF-110 nit). Keyboard users reach every link with Tab (the browser scrolls them in).
 */
export function CategoryStrip({ categories }: { categories: CategoryNode[] }) {
  const listRef = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => {
      const max = el.scrollWidth - el.clientWidth;
      setEdges({ start: el.scrollLeft > 1, end: el.scrollLeft < max - 1 });
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, [categories]);

  const scroll = (dir: 1 | -1) => {
    const el = listRef.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: reduce ? "auto" : "smooth" });
  };

  if (categories.length === 0) return null;
  const arrow =
    "absolute top-1/2 z-10 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-pill border border-line bg-surface-raised text-ink shadow-card hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";
  return (
    <nav
      aria-label="Popular categories"
      className="border-t border-line max-md:hidden"
      data-testid="category-strip"
    >
      <div className="relative mx-auto max-w-[1280px]">
        <ul ref={listRef} className="flex gap-6 overflow-x-auto px-4 md:px-8">
          {categories.map((c) => (
            <li key={c.id} className="shrink-0">
              <Link
                href={categoryHref(c)}
                className="t-body-strong inline-flex min-h-10 items-center rounded-sm whitespace-nowrap text-ink-muted hover:text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
              >
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
        {edges.start ? (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-16 bg-linear-to-r from-surface-raised to-transparent"
            />
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => scroll(-1)}
              className={cn(arrow, "left-2")}
            >
              <ChevronRight size={16} className="rotate-180" />
            </button>
          </>
        ) : null}
        {edges.end ? (
          <>
            <span
              aria-hidden="true"
              data-testid="category-strip-fade"
              className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-linear-to-l from-surface-raised from-40% to-transparent"
            />
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => scroll(1)}
              data-testid="category-strip-more"
              title="More categories"
              className={cn(arrow, "right-2")}
            >
              <ChevronRight size={16} />
            </button>
          </>
        ) : null}
      </div>
    </nav>
  );
}
