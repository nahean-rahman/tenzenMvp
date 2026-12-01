"use client";
import { Search, X } from "lucide-react";
import {
  forwardRef,
  Fragment,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "../cn";
import { highlightParts } from "../lib/discovery";
import { Button } from "./button";
import { SegmentedControl, type SegmentOption } from "./discovery-filters";
import { DefaultLink, type LinkComponent } from "./link";
import { Spinner } from "./spinner";
import { controlBorder, focusRing } from "./ui-classes";

/* ---------------------------------------------------------------- SearchBox */
export interface SearchSuggestion {
  id: string;
  label: string;
  /** Group heading, e.g. "Products", "Suppliers", "Categories". Consecutive items with the same group are grouped. */
  group?: string;
  /** Secondary text, e.g. "in Jute" or "SUP-1001". */
  hint?: string;
}

export interface SearchBoxProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Enter or the Search button with no suggestion active. */
  onSubmit: (value: string) => void;
  suggestions?: readonly SearchSuggestion[];
  onSelectSuggestion?: (s: SearchSuggestion) => void;
  /** Suggestions are being fetched (SRCH-01). */
  loading?: boolean;
  /** Accessible (and, with `showLabel`, visible) label. */
  label?: string;
  showLabel?: boolean;
  placeholder?: string;
  submitLabel?: string;
  /** Characters before suggestions show (default 2). */
  minChars?: number;
  emptyText?: string;
  size?: "md" | "lg";
  className?: string;
}

/**
 * Search field with suggestions: ARIA 1.2 combobox + listbox (grouped), `aria-activedescendant`, inside a
 * `role="search"` form. Opens on typing (never on focus), ArrowDown/Up move, Enter picks the active suggestion or
 * submits the text, Esc closes then clears, Tab leaves. The suggestion count is announced politely.
 */
export const SearchBox = forwardRef<HTMLInputElement, SearchBoxProps>(function SearchBox(
  {
    value,
    onValueChange,
    onSubmit,
    suggestions = [],
    onSelectSuggestion,
    loading,
    label = "Search products and suppliers",
    showLabel,
    placeholder,
    submitLabel = "Search",
    minChars = 2,
    emptyText = "No suggestions. Press Enter to search.",
    size = "md",
    className,
  },
  ref,
) {
  const uid = useId();
  const inputId = `${uid}-input`;
  const listId = `${uid}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const localRef = useRef<HTMLInputElement | null>(null);
  const enough = value.trim().length >= minChars;
  const expanded = open && enough;
  const groups = useMemo(() => {
    const out: { name: string | undefined; items: { s: SearchSuggestion; index: number }[] }[] = [];
    suggestions.forEach((s, index) => {
      const last = out[out.length - 1];
      if (last && last.name === s.group) last.items.push({ s, index });
      else out.push({ name: s.group, items: [{ s, index }] });
    });
    return out;
  }, [suggestions]);
  const optionId = (i: number) => `${uid}-opt-${i}`;
  const pick = (s: SearchSuggestion) => {
    setOpen(false);
    setActive(-1);
    onSelectSuggestion?.(s);
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setOpen(false);
    setActive(-1);
    onSubmit(value.trim());
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = suggestions.length;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) setOpen(true);
        if (n) setActive((a) => (a + 1) % n);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (!open) setOpen(true);
        if (n) setActive((a) => (a <= 0 ? n - 1 : a - 1));
        break;
      case "Home":
      case "End":
        if (expanded && n && active >= 0) {
          e.preventDefault();
          setActive(e.key === "Home" ? 0 : n - 1);
        }
        break;
      case "Enter":
        if (expanded && active >= 0 && suggestions[active]) {
          e.preventDefault();
          pick(suggestions[active]);
        }
        break;
      case "Escape":
        if (expanded) {
          e.preventDefault();
          setOpen(false);
          setActive(-1);
        } else if (value) {
          e.preventDefault();
          onValueChange("");
        }
        break;
      default:
        break;
    }
  };
  const status = !expanded
    ? ""
    : loading
      ? "Loading suggestions"
      : suggestions.length
        ? `${suggestions.length} ${suggestions.length === 1 ? "suggestion" : "suggestions"} available. Use the arrow keys to choose.`
        : emptyText;
  const big = size === "lg";
  return (
    <form
      role="search"
      aria-label={label}
      onSubmit={submit}
      className={cn("relative flex min-w-0 flex-col gap-1", className)}
    >
      <label htmlFor={inputId} className={cn(showLabel ? "t-body-strong text-ink" : "sr-only")}>
        {label}
      </label>
      <div className="flex min-w-0 gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            size={18}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted"
          />
          <input
            ref={(el) => {
              localRef.current = el;
              if (typeof ref === "function") ref(el);
              else if (ref) ref.current = el;
            }}
            id={inputId}
            type="search"
            role="combobox"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
            autoComplete="off"
            enterKeyHint="search"
            value={value}
            placeholder={placeholder}
            onChange={(e) => {
              onValueChange(e.target.value);
              setOpen(true);
              setActive(-1);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => {
              setOpen(false);
              setActive(-1);
            }}
            className={cn(
              "block w-full min-w-0 rounded-md border bg-surface-raised pr-10 pl-10 text-ink placeholder:text-ink-muted",
              "text-[16px] leading-6 md:text-[14px] md:leading-5 [&::-webkit-search-cancel-button]:hidden",
              big ? "min-h-12" : "min-h-10 max-md:min-h-11",
              controlBorder(false),
              focusRing,
            )}
          />
          {value ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                onValueChange("");
                setOpen(false);
                localRef.current?.focus();
              }}
              className={cn(
                "absolute top-1/2 right-1 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-neutral-100 hover:text-ink max-md:size-10",
                focusRing,
              )}
            >
              <X aria-hidden="true" size={16} />
            </button>
          ) : null}
        </div>
        <Button
          type="submit"
          variant="primary"
          size={big ? "lg" : "md"}
          iconLeft={<Search aria-hidden="true" size={16} />}
        >
          <span className={cn(!big && "max-md:sr-only")}>{submitLabel}</span>
        </Button>
      </div>
      {expanded && (loading || suggestions.length === 0) ? (
        // Loading / no-match message: visual only (the live region below announces it); not a listbox.
        <div
          aria-hidden="true"
          className="t-body absolute inset-x-0 top-full z-[70] mt-1 flex items-center gap-2 rounded-lg border border-line bg-surface-raised px-4 py-3 text-ink-muted shadow-raised"
        >
          {loading ? (
            <>
              <Spinner /> Loading suggestions
            </>
          ) : (
            emptyText
          )}
        </div>
      ) : null}
      <div
        id={listId}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={!expanded || loading || suggestions.length === 0}
        className="absolute inset-x-0 top-full z-[70] mt-1 max-h-80 overflow-y-auto rounded-lg border border-line bg-surface-raised p-1 shadow-raised"
        // Keep focus in the input while a pointer picks an option.
        onMouseDown={(e) => e.preventDefault()}
      >
        {groups.map((g, gi) => {
          const items = g.items.map(({ s, index }) => (
            <div
              key={s.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              onClick={() => pick(s)}
              onMouseMove={() => setActive(index)}
              className={cn(
                "flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-ink max-md:min-h-11",
                index === active && "bg-slate-teal-50 outline-2 -outline-offset-2 outline-ink",
              )}
            >
              <span className="t-body min-w-0 [overflow-wrap:anywhere]">
                {highlightParts(s.label, value).map((p, i) =>
                  p.match ? (
                    <span key={i} className="font-semibold">
                      {p.text}
                    </span>
                  ) : (
                    <span key={i}>{p.text}</span>
                  ),
                )}
              </span>
              {s.hint ? <span className="t-small shrink-0 text-ink-muted">{s.hint}</span> : null}
            </div>
          ));
          if (!g.name) return <Fragment key={`g${gi}`}>{items}</Fragment>;
          const hid = `${uid}-g${gi}`;
          return (
            <div key={`g${gi}`} role="group" aria-labelledby={hid}>
              <div
                id={hid}
                role="presentation"
                className="t-label-caps px-3 pt-2 pb-1 text-ink-muted"
              >
                {g.name}
              </div>
              {items}
            </div>
          );
        })}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
});

/* --------------------------------------------------------------- HeroSearch */
export interface HeroSearchProps {
  /** Small trust label above the headline, e.g. "Verified Bangladeshi Manufacturers". */
  eyebrow?: string;
  headline: ReactNode;
  subline?: ReactNode;
  /** Products / Suppliers switch (spec 04 §1 "type toggle"). */
  searchType: string;
  onSearchTypeChange: (type: string) => void;
  typeOptions?: readonly SegmentOption[];
  search: Omit<SearchBoxProps, "size" | "showLabel">;
  popular?: readonly { label: string; href: string }[];
  /** e.g. "Verified suppliers · products · buyers in …" (real counts from the API only). */
  trustLine?: ReactNode;
  /** Below the trust line, e.g. "New to Tenzen? Create a buyer account · Sign in". */
  footer?: ReactNode;
  /** 1 on the homepage (the hero holds the page h1); 2 where the page already has one. */
  headingLevel?: 1 | 2;
  linkComponent?: LinkComponent;
  className?: string;
}

/** WF-001 hero (spec 04 §1 item 1): charcoal band, page h1, search with type switch, popular searches, trust line. */
export function HeroSearch({
  eyebrow,
  headline,
  subline,
  searchType,
  onSearchTypeChange,
  typeOptions = [
    { value: "products", label: "Products" },
    { value: "suppliers", label: "Suppliers" },
  ],
  search,
  popular = [],
  trustLine,
  footer,
  headingLevel = 1,
  linkComponent: Link = DefaultLink,
  className,
}: HeroSearchProps) {
  const headingId = useId();
  const H = `h${headingLevel}` as "h1" | "h2";
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex flex-col gap-5 rounded-xl bg-night-deep px-4 py-8 text-on-night md:px-12 md:py-14",
        className,
      )}
      data-testid="hero-search"
    >
      {eyebrow ? (
        <p className="t-small inline-flex self-start rounded-pill bg-night-active px-3 py-1 font-semibold text-on-night">
          {eyebrow}
        </p>
      ) : null}
      <H id={headingId} className="t-display max-w-3xl text-on-night [overflow-wrap:anywhere]">
        {headline}
      </H>
      {subline ? <p className="t-body-lg max-w-2xl text-on-night-muted">{subline}</p> : null}
      <div className="flex max-w-3xl flex-col gap-3 rounded-xl bg-surface-raised p-3 text-ink md:p-4">
        <SegmentedControl
          label="Search in"
          options={typeOptions}
          value={searchType}
          onValueChange={onSearchTypeChange}
          size="sm"
          className="self-start"
        />
        <SearchBox {...search} size="lg" />
      </div>
      {popular.length ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="t-small text-on-night-muted" id={`${headingId}-pop`}>
            Popular:
          </span>
          <ul aria-labelledby={`${headingId}-pop`} className="flex flex-wrap gap-x-3 gap-y-1">
            {popular.map((p) => (
              <li key={p.href}>
                <Link
                  href={p.href}
                  className={cn(
                    "t-small inline-flex min-h-8 items-center rounded-sm text-on-night underline underline-offset-2 hover:text-surface-raised max-md:min-h-11",
                    focusRing,
                  )}
                >
                  {p.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {trustLine ? <p className="t-small text-on-night-muted">{trustLine}</p> : null}
      {footer ? <div className="t-small text-on-night">{footer}</div> : null}
    </section>
  );
}

/* ------------------------------------------------------------ SectionHeader */
export interface SectionHeaderProps {
  title: string;
  /** Id for the heading so the section can use aria-labelledby. */
  id?: string;
  subtitle?: ReactNode;
  eyebrow?: string;
  /** "View All" style link; its accessible name includes the title ("View All Featured Products"). */
  action?: { label: string; href: string };
  headingLevel?: 2 | 3;
  linkComponent?: LinkComponent;
  className?: string;
}

/** Homepage / landing section header (WF-001 "Featured Products … View All"). */
export function SectionHeader({
  title,
  id,
  subtitle,
  eyebrow,
  action,
  headingLevel = 2,
  linkComponent: Link = DefaultLink,
  className,
}: SectionHeaderProps) {
  const H = `h${headingLevel}` as "h2" | "h3";
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-4 gap-y-2", className)}>
      <div className="min-w-0">
        {eyebrow ? <p className="t-label-caps mb-1 text-ink-muted">{eyebrow}</p> : null}
        <H
          id={id}
          className={cn(headingLevel === 2 ? "t-h2" : "t-h3", "text-ink [overflow-wrap:anywhere]")}
        >
          {title}
        </H>
        {subtitle ? <p className="t-body mt-1 max-w-2xl text-ink-muted">{subtitle}</p> : null}
      </div>
      {action ? (
        <Link
          href={action.href}
          className={cn(
            "t-body-strong inline-flex min-h-10 items-center rounded-sm text-brand-orange-ink underline-offset-2 hover:underline max-md:min-h-11",
            focusRing,
          )}
        >
          {action.label}
          <span className="sr-only"> {title}</span>
        </Link>
      ) : null}
    </div>
  );
}
