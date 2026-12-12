"use client";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { HeroSearch, type SearchSuggestion } from "@tenzen/ui";
import { addRecent, loadRecent, saveRecent, searchHref } from "@/components/shell/recent-searches";

type Scope = "products" | "suppliers";

interface SuggestResponse {
  products: { id: string; slug: string; name: string; category: { name: string } }[];
  suppliers: { id: string; slug: string; name: string; district: string | null }[];
  categories: { id: string; slug: string; name: string; productCount: number }[];
  terms: string[];
}

/** Where a picked suggestion goes; `id` is `<kind>:<target>` so the label can repeat across groups. */
function suggestionsOf(r: SuggestResponse, scope: Scope): SearchSuggestion[] {
  const out: SearchSuggestion[] = [];
  if (scope === "products") {
    for (const t of r.terms.slice(0, 4)) out.push({ id: `term:${t}`, label: t, group: "Searches" });
    for (const p of r.products.slice(0, 5))
      out.push({
        id: `p:/p/${p.slug}-${p.id}`,
        label: p.name,
        group: "Products",
        hint: p.category.name,
      });
    for (const c of r.categories.slice(0, 3))
      out.push({ id: `c:/c/${c.slug}`, label: c.name, group: "Categories" });
  } else {
    for (const s of r.suppliers.slice(0, 6))
      out.push({
        id: `s:/s/${s.slug}-${s.id}`,
        label: s.name,
        group: "Suppliers",
        hint: s.district ?? s.id,
      });
  }
  return out;
}

/**
 * WF-001 hero (spec 04 §1 item 1): the page h1, the Products / Suppliers switch and the search box with SRCH-01
 * type-ahead (debounced 250 ms, public records only). Submitting goes to `/search?q=&type=` and is remembered in this
 * browser's recent searches (the WF-113 overlay list). Popular-search chips (BR-DISC-09, B-60) are the most frequent
 * searches of the last 30 days, and none while FF_DISCOVERY_PERSONALIZATION is off.
 */
export function HomeHero({
  popular,
  trustLine,
  footer,
}: {
  popular: readonly string[];
  trustLine: ReactNode;
  footer?: ReactNode;
}) {
  const router = useRouter();
  const [scope, setScope] = useState<Scope>("products");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const abort = useRef<AbortController | null>(null);

  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      abort.current?.abort();
    },
    [],
  );

  /** Debounced SRCH-01 call (at least 200 ms per the contract); a newer keystroke cancels the older request. */
  const schedule = (value: string, s: Scope) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    abort.current?.abort();
    const term = value.trim();
    if (term.length < 2) {
      setSuggestions([]);
      setLoading(false);
      return;
    }
    const ctl = new AbortController();
    abort.current = ctl;
    setLoading(true);
    timer.current = window.setTimeout(async () => {
      try {
        const p = new URLSearchParams({ q: term.slice(0, 100), scope: s, limit: "6" });
        const res = await fetch(`/api/v1/search/suggest?${p.toString()}`, {
          signal: ctl.signal,
          headers: { accept: "application/json" },
        });
        if (!res.ok) throw new Error(String(res.status));
        setSuggestions(suggestionsOf((await res.json()) as SuggestResponse, s));
      } catch {
        // Suggestions are optional: on failure the box still searches on Enter.
        if (!ctl.signal.aborted) setSuggestions([]);
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 250);
  };

  const go = (query: string) => {
    const clean = query.trim();
    if (!clean) {
      router.push(`/search?type=${scope}`);
      return;
    }
    saveRecent(addRecent(loadRecent(), clean));
    router.push(searchHref("/search", clean, scope));
  };

  return (
    <HeroSearch
      eyebrow="Verified Bangladeshi Manufacturers"
      headline="Source directly from verified Bangladeshi manufacturers"
      subline="Garments, home textiles, jute, leather and more from document-checked factories and exporters in Bangladesh. Compare quotes, order and track shipments in one place."
      searchType={scope}
      onSearchTypeChange={(v) => {
        const next: Scope = v === "suppliers" ? "suppliers" : "products";
        setScope(next);
        schedule(q, next);
      }}
      search={{
        value: q,
        onValueChange: (v) => {
          setQ(v);
          schedule(v, scope);
        },
        onSubmit: go,
        suggestions,
        loading,
        onSelectSuggestion: (s) => {
          const [kind, ...rest] = s.id.split(":");
          const target = rest.join(":");
          if (kind === "term") go(target);
          else router.push(target);
        },
        label: scope === "products" ? "Search products" : "Search suppliers",
        placeholder:
          scope === "products"
            ? "Search jute bags, denim, leather wallets, HS code or spec…"
            : "Search suppliers by name, product or district…",
      }}
      popular={popular.map((p) => ({ label: p.charAt(0).toUpperCase() + p.slice(1), href: searchHref("/search", p, "products") }))}
      trustLine={trustLine}
      footer={footer}
      headingLevel={1}
      linkComponent={Link}
    />
  );
}
