"use client";
import {
  ActiveFilterChips,
  Breadcrumbs,
  Button,
  CardGrid,
  CategoryTile,
  FacetFilterPanel,
  FacetPanelSkeleton,
  FilterSheet,
  FormField,
  HeroSearch,
  ImageGallery,
  Input,
  NoResultsState,
  Pagination,
  PriceTierTable,
  ProductCard,
  RadioGroup,
  ResultsSummary,
  SaveToggle,
  ScrollStrip,
  SearchBox,
  SectionHeader,
  SortSelect,
  StickyActionBar,
  Switch,
  SupplierCard,
  TrustPanel,
  ViewToggle,
  pageHref,
  type ActiveFilter,
  type FacetChange,
  type FacetGroup,
  type ProductCardProps,
  type ResultsView,
  type SearchSuggestion,
  type TimelineEntry,
} from "@tenzen/ui";
import { Heart } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { DemoSection, SubHeading } from "../section";

/*
 * Demo-only fixtures (fictional, spec 11 companies). Shipped screens get all of this from the CATL/SRCH APIs; the
 * components never fetch. Images are the labelled samples in /public/sample.
 */
type DemoState = "default" | "loading" | "empty" | "error";
const img = (name: string, alt: string) => ({ src: `/sample/${name}.svg`, alt });
const pieces = { one: "Piece", other: "Pieces" };
const yards = { one: "Yard", other: "Yards" };

function StateSwitch({
  name,
  value,
  onChange,
  states = ["default", "loading", "empty", "error"],
}: {
  name: string;
  value: DemoState;
  onChange: (s: DemoState) => void;
  states?: DemoState[];
}) {
  return (
    <RadioGroup
      aria-label={`${name} demo state`}
      orientation="horizontal"
      value={value}
      onValueChange={(v) => onChange(v as DemoState)}
      options={states.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))}
    />
  );
}

/** Visible, announced result of the last demo action (stands in for the screen's real handler). */
function ActionLog({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p role="status" data-testid={`${id}-log`} className="t-small min-h-5 text-ink-muted">
      {children}
    </p>
  );
}

interface DemoProduct {
  id: string;
  name: string;
  category: string;
  supplier: ProductCardProps["supplier"];
  minMinor: number;
  maxMinor: number;
  unit: { one: string; other: string };
  moq: number;
  lead: [number, number];
  certs: string[];
  image: { src: string; alt: string };
}

const PRODUCTS: DemoProduct[] = [
  {
    id: "PRD-5101",
    name: "Natural Jute Shopping Bag with Cotton Web Handles",
    category: "Jute",
    supplier: {
      name: "Rupsha Jute Mills",
      location: "Khulna",
      verificationLevel: "verified_exporter",
      years: 22,
    },
    minMinor: 120,
    maxMinor: 165,
    unit: pieces,
    moq: 1000,
    lead: [25, 30],
    certs: ["OEKO-TEX"],
    image: img("jute-products", "Natural jute shopping bag (sample image)"),
  },
  {
    id: "PRD-5102",
    name: "Hessian Jute Fabric Roll 40 inch",
    category: "Jute",
    supplier: {
      name: "Rupsha Jute Mills",
      location: "Khulna",
      verificationLevel: "verified_exporter",
      years: 22,
    },
    minMinor: 85,
    maxMinor: 110,
    unit: yards,
    moq: 5000,
    lead: [20, 25],
    certs: [],
    image: img("jute-products", "Hessian jute fabric roll (sample image)"),
  },
  {
    id: "PRD-5201",
    name: "Men's Cotton Piqué Polo Shirt",
    category: "Garments & Textiles",
    supplier: {
      name: "Ananta Apparels",
      location: "Gazipur",
      verificationLevel: "audited",
      years: 15,
    },
    minMinor: 380,
    maxMinor: 460,
    unit: pieces,
    moq: 500,
    lead: [30, 45],
    certs: ["BSCI", "WRAP"],
    image: img("garments-textiles", "Cotton piqué polo shirt (sample image)"),
  },
  {
    id: "PRD-5301",
    name: "Stretch Denim Fabric 11 oz",
    category: "Garments & Textiles",
    supplier: {
      name: "Meghna Denim",
      location: "Narayanganj",
      verificationLevel: "verified",
      years: 9,
    },
    minMinor: 310,
    maxMinor: 370,
    unit: yards,
    moq: 3000,
    lead: [14, 15],
    certs: ["GOTS"],
    image: img("garments-textiles", "Stretch denim fabric (sample image)"),
  },
  {
    id: "PRD-5401",
    name: "Handwoven Kantha Throw",
    category: "Handicrafts",
    supplier: {
      name: "Karukaj Crafts",
      location: "Jashore",
      verificationLevel: "verified",
      years: 7,
    },
    minMinor: 1400,
    maxMinor: 1800,
    unit: pieces,
    moq: 100,
    lead: [40, 60],
    certs: ["GOTS"],
    image: img("handicrafts", "Handwoven kantha throw (sample image)"),
  },
  {
    id: "PRD-5501",
    name: "Terry Bath Towel 500 GSM",
    category: "Home Textiles",
    supplier: {
      name: "Nakshi Home Textiles",
      location: "Narsingdi",
      verificationLevel: "verified",
      years: 11,
    },
    minMinor: 240,
    maxMinor: 295,
    unit: pieces,
    moq: 2000,
    lead: [20, 30],
    certs: ["OEKO-TEX", "BSCI"],
    image: img("home-textiles", "Terry bath towel (sample image)"),
  },
];

const LEVEL_LABEL = {
  verified: "Verified",
  verified_exporter: "Verified Exporter",
  audited: "Audited Factory",
};

export function DiscoveryDemo() {
  return (
    <>
      <CardsDemo />
      <ResultsDemo />
      <SuppliersDemo />
      <SearchDemo />
      <HomeBlocksDemo />
      <GalleryDemo />
      <TiersDemo />
      <StickyBarDemo />
      <TrustDemo />
    </>
  );
}

/* ------------------------------------------------------------ Product cards */
function CardsDemo() {
  const [saved, setSaved] = useState<Record<string, boolean>>({ "PRD-5201": true });
  const [log, setLog] = useState("");
  const toggle = (p: DemoProduct) => (next: boolean) => {
    setSaved((s) => ({ ...s, [p.id]: next }));
    setLog(`${next ? "Saved" : "Removed"} ${p.name}`);
  };
  const card = (p: DemoProduct, extra: Partial<ProductCardProps> = {}) => (
    <ProductCard
      key={p.id}
      name={p.name}
      href={`#${p.id}`}
      category={p.category}
      supplier={p.supplier}
      image={p.image}
      price={{ minMinor: p.minMinor, maxMinor: p.maxMinor, currency: "USD", unit: p.unit.one }}
      moq={{ quantity: p.moq, unit: p.unit }}
      linkComponent={Link}
      saveSlot={<SaveToggle itemName={p.name} saved={Boolean(saved[p.id])} onToggle={toggle(p)} />}
      primaryAction={{
        label: "Contact Supplier",
        onClick: () => setLog(`Contact Supplier: ${p.name}`),
      }}
      {...extra}
    />
  );
  const [a, b, c, d] = PRODUCTS as [DemoProduct, DemoProduct, DemoProduct, DemoProduct];
  return (
    <DemoSection
      id="ds-product-card"
      title="Product Card (WF-005)"
      intro="Grid variant: image (4:3), verification badge (BR-VER-14; none for Unverified), save toggle, category, title (2 lines), supplier, price range in the display currency, MOQ, and one orange action. The whole card is one link; Featured, approximate (converted) price, no image and unavailable (BR-DISC-04) states."
    >
      <CardGrid kind="products" label="Product card states">
        {card(a)}
        {card(c, { featured: true, leadTime: { minDays: 30, maxDays: 45 } })}
        {card(b, {
          image: null,
          price: { minMinor: 10500, maxMinor: 13500, currency: "BDT", unit: "Yard", approx: true },
        })}
        {card(d, { unavailable: true })}
      </CardGrid>
      <ActionLog id="cards">{log}</ActionLog>
      <SubHeading>List variant (WF-004)</SubHeading>
      <div className="flex flex-col gap-3">
        {[PRODUCTS[0]!, PRODUCTS[2]!].map((p) =>
          card(p, {
            variant: "list",
            productId: p.id,
            leadTime: { minDays: p.lead[0], maxDays: p.lead[1] },
            origin: `${p.supplier.location}, BD`,
            certifications: p.certs,
            exportMarkets: ["EU", "USA", "UK"],
            specs: [
              {
                label: "Material",
                value: p.category === "Jute" ? "Natural jute 10 oz" : "100% cotton piqué",
              },
              { label: "HS code", value: p.category === "Jute" ? "6305.10" : "6105.10" },
            ],
          }),
        )}
      </div>
    </DemoSection>
  );
}

/* -------------------------------------------------------- Results + filters */
interface Filters {
  level: string[];
  cert: string[];
  price: { min: number | null; max: number | null };
  lead: string | null;
}
const NO_FILTERS: Filters = { level: [], cert: [], price: { min: null, max: null }, lead: null };
const LEADS = [
  { value: "15", label: "15 days or less" },
  { value: "30", label: "30 days or less" },
  { value: "60", label: "60 days or less" },
];

function matches(p: DemoProduct, f: Filters, skip?: keyof Filters) {
  if (skip !== "level" && f.level.length && !f.level.includes(p.supplier.verificationLevel))
    return false;
  if (skip !== "cert" && f.cert.length && !p.certs.some((c) => f.cert.includes(c))) return false;
  if (skip !== "price") {
    if (f.price.min != null && p.maxMinor < f.price.min * 100) return false;
    if (f.price.max != null && p.minMinor > f.price.max * 100) return false;
  }
  if (skip !== "lead" && f.lead && p.lead[1] > Number(f.lead)) return false;
  return true;
}

function applyChange(f: Filters, c: FacetChange): Filters {
  if (c.kind === "checkbox") {
    const key = c.groupId as "level" | "cert";
    const cur = f[key];
    return { ...f, [key]: c.checked ? [...cur, c.value] : cur.filter((v) => v !== c.value) };
  }
  if (c.kind === "radio") return { ...f, lead: c.value };
  return { ...f, price: { min: c.min, max: c.max } };
}

function chipsFor(f: Filters): ActiveFilter[] {
  return [
    ...f.level.map((v) => ({
      key: `level:${v}`,
      label: LEVEL_LABEL[v as keyof typeof LEVEL_LABEL] ?? v,
    })),
    ...f.cert.map((v) => ({ key: `cert:${v}`, label: v })),
    ...(f.price.min != null || f.price.max != null
      ? [
          {
            key: "price",
            label: `Price: ${f.price.min != null ? `$${f.price.min}` : "any"} – ${f.price.max != null ? `$${f.price.max}` : "any"}`,
          },
        ]
      : []),
    ...(f.lead
      ? [{ key: "lead", label: LEADS.find((l) => l.value === f.lead)?.label ?? f.lead }]
      : []),
  ];
}

function removeChip(f: Filters, key: string): Filters {
  const [k, v] = key.split(":");
  if (k === "level") return { ...f, level: f.level.filter((x) => x !== v) };
  if (k === "cert") return { ...f, cert: f.cert.filter((x) => x !== v) };
  if (k === "price") return { ...f, price: { min: null, max: null } };
  return { ...f, lead: null };
}

function groupsFor(f: Filters): FacetGroup[] {
  const countBy = (skip: keyof Filters, pred: (p: DemoProduct) => boolean) =>
    PRODUCTS.filter((p) => matches(p, f, skip) && pred(p)).length;
  return [
    {
      kind: "checkbox",
      id: "level",
      label: "Verified supplier",
      selected: f.level,
      options: (["verified", "verified_exporter", "audited"] as const).map((l) => ({
        value: l,
        label: LEVEL_LABEL[l],
        count: countBy("level", (p) => p.supplier.verificationLevel === l),
      })),
    },
    {
      kind: "checkbox",
      id: "cert",
      label: "Certifications",
      selected: f.cert,
      limit: 3,
      options: ["OEKO-TEX", "GOTS", "BSCI", "WRAP", "ISO 9001", "HACCP"].map((c) => ({
        value: c,
        label: c,
        count: countBy("cert", (p) => p.certs.includes(c)),
      })),
    },
    {
      kind: "range",
      id: "price",
      label: "Price (USD)",
      noun: "price",
      min: f.price.min,
      max: f.price.max,
      prefix: "$",
      decimals: 2,
      hint: "Per unit, in your display currency.",
    },
    {
      kind: "radio",
      id: "lead",
      label: "Lead time",
      selected: f.lead,
      options: LEADS.map((l) => ({
        ...l,
        count: countBy("lead", (p) => p.lead[1] <= Number(l.value)),
      })),
    },
  ];
}

const SORTS = [
  { value: "relevance", label: "Relevance" },
  { value: "newest", label: "Newest" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
  { value: "moq_asc", label: "MOQ: low to high" },
];

function ResultsDemo() {
  const params = useSearchParams();
  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [staged, setStaged] = useState<Filters>(NO_FILTERS);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [view, setView] = useState<ResultsView>("grid");
  const [sort, setSort] = useState("relevance");
  const [state, setState] = useState<DemoState>("default");
  const results = useMemo(() => {
    const list = PRODUCTS.filter((p) => matches(p, filters));
    const by: Record<string, (a: DemoProduct, b: DemoProduct) => number> = {
      price_asc: (a, b) => a.minMinor - b.minMinor,
      price_desc: (a, b) => b.maxMinor - a.maxMinor,
      moq_asc: (a, b) => a.moq - b.moq,
    };
    return by[sort] ? [...list].sort(by[sort]) : list;
  }, [filters, sort]);
  const chips = chipsFor(filters);
  const loading = state === "loading";
  const shown = state === "empty" ? [] : results;
  const panel = (f: Filters, onChange: (c: FacetChange) => void, hideTitle = false) => (
    <FacetFilterPanel
      groups={groupsFor(f)}
      onChange={onChange}
      onClearAll={() => setFilters(NO_FILTERS)}
      activeCount={chipsFor(f).length}
      countNoun="products"
      hideTitle={hideTitle}
    />
  );
  return (
    <DemoSection
      id="ds-results"
      title="Results Page Pattern (WF-003, WF-004)"
      intro="Filter panel with disjunctive counts, active filter chips, sort, grid/list toggle, live result summary, crawlable pagination (?page=N links) and the zero-results state. Below 768px the panel moves into the Filters sheet with a sticky Apply."
    >
      <StateSwitch
        name="Results"
        value={state}
        onChange={setState}
        states={["default", "loading", "empty"]}
      />
      <Breadcrumbs
        linkComponent={Link}
        items={[
          { label: "Home", href: "#ds-results" },
          { label: "Products", href: "#ds-results" },
          { label: "Jute" },
        ]}
      />
      <div className="flex flex-col gap-6 md:flex-row">
        <aside className="max-md:hidden md:w-[260px] md:shrink-0" aria-label="Product filters">
          {loading ? (
            <FacetPanelSkeleton />
          ) : (
            panel(filters, (c) => setFilters((f) => applyChange(f, c)))
          )}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ResultsSummary
              page={1}
              pageSize={24}
              total={shown.length}
              noun="products"
              query="jute"
              loading={loading}
            />
            <div className="flex flex-wrap items-center gap-2">
              <FilterSheet
                open={sheetOpen}
                onOpenChange={(o) => {
                  if (o) setStaged(filters);
                  setSheetOpen(o);
                }}
                activeCount={chips.length}
                onApply={() => setFilters(staged)}
                onClearAll={() => setStaged(NO_FILTERS)}
                resultCount={PRODUCTS.filter((p) => matches(p, staged)).length}
              >
                {panel(staged, (c) => setStaged((f) => applyChange(f, c)), true)}
              </FilterSheet>
              <SortSelect options={SORTS} value={sort} onValueChange={setSort} />
              <ViewToggle value={view} onValueChange={setView} />
            </div>
          </div>
          <ActiveFilterChips
            filters={chips}
            onRemove={(k) => setFilters((f) => removeChip(f, k))}
            onClearAll={() => setFilters(NO_FILTERS)}
          />
          {loading ? (
            <CardGrid kind="products" label="Products" loading loadingCount={4} />
          ) : shown.length === 0 ? (
            <NoResultsState
              query="jute"
              hasFilters={chips.length > 0}
              onClearFilters={() => setFilters(NO_FILTERS)}
              suggestions={[
                { label: "hessian", href: "?q=hessian#ds-results" },
                { label: "jute bag", href: "?q=jute+bag#ds-results" },
              ]}
              linkComponent={Link}
            />
          ) : (
            <CardGrid kind={view === "grid" ? "products" : "product-list"} label="Products">
              {shown.map((p) => (
                <ProductCard
                  key={p.id}
                  variant={view}
                  name={p.name}
                  href={`#${p.id}`}
                  productId={p.id}
                  category={p.category}
                  supplier={p.supplier}
                  image={p.image}
                  price={{
                    minMinor: p.minMinor,
                    maxMinor: p.maxMinor,
                    currency: "USD",
                    unit: p.unit.one,
                  }}
                  moq={{ quantity: p.moq, unit: p.unit }}
                  leadTime={{ minDays: p.lead[0], maxDays: p.lead[1] }}
                  certifications={p.certs}
                  linkComponent={Link}
                  primaryAction={{ label: "Contact Supplier", onClick: () => undefined }}
                />
              ))}
            </CardGrid>
          )}
          <Pagination
            page={page}
            pageCount={13}
            linkComponent={Link}
            hrefForPage={(n) => `${pageHref("/__styleguide/discovery", {}, n)}#ds-results`}
          />
        </div>
      </div>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- Suppliers */
function SuppliersDemo() {
  const [saved, setSaved] = useState(false);
  const [log, setLog] = useState("");
  return (
    <DemoSection
      id="ds-supplier-card"
      title="Supplier Card (WF-008, WF-001, WF-011)"
      intro="Logo, cover strip, name, verification badge, SUP- id, type, location, years, main products, export markets, response metrics (shown as — while FF_SUPPLIER_METRICS is off), product thumbnails and one orange action."
    >
      <CardGrid kind="suppliers" label="Supplier card states">
        <SupplierCard
          name="Rupsha Jute Mills"
          href="#SUP-1001"
          supplierId="SUP-1001"
          verificationLevel="verified_exporter"
          supplierType="Manufacturer"
          location="Khulna"
          years={22}
          employees="500–999"
          mainCategories={["Jute yarn", "Jute bags", "Hessian"]}
          exportMarkets={["EU", "USA"]}
          responseRate={null}
          responseTime={null}
          products={[
            img("jute-products", "Jute bag (sample image)"),
            img("jute-products", "Hessian roll (sample image)"),
            img("jute-products", "Jute yarn (sample image)"),
          ]}
          linkComponent={Link}
          saveSlot={
            <SaveToggle
              itemName="Rupsha Jute Mills"
              saved={saved}
              onToggle={(n) => {
                setSaved(n);
                setLog(n ? "Saved Rupsha Jute Mills" : "Removed Rupsha Jute Mills");
              }}
            />
          }
          primaryAction={{
            label: "Send Inquiry",
            onClick: () => setLog("Send Inquiry: Rupsha Jute Mills"),
          }}
          secondaryAction={{ label: "View Profile", href: "#SUP-1001" }}
        />
        <SupplierCard
          name="Ananta Apparels"
          href="#SUP-1002"
          supplierId="SUP-1002"
          verificationLevel="audited"
          supplierType="Manufacturer"
          location="Gazipur"
          years={15}
          mainCategories={["Polo shirts", "Hoodies"]}
          responseRate="96%"
          responseTime="≤ 12h"
          linkComponent={Link}
          primaryAction={{
            label: "Send Inquiry",
            onClick: () => setLog("Send Inquiry: Ananta Apparels"),
          }}
        />
        <SupplierCard
          name="Sonali Agro Foods"
          href="#SUP-1009"
          supplierId="SUP-1009"
          verificationLevel="verified"
          supplierType="Exporter"
          location="Bogura"
          mainCategories={["Spices", "Puffed rice"]}
          linkComponent={Link}
          primaryAction={{
            label: "Send Inquiry",
            disabledReason: "Sign in with a buyer account to send inquiries.",
          }}
        />
      </CardGrid>
      <ActionLog id="suppliers">{log}</ActionLog>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ Search */
const SUGGESTIONS: SearchSuggestion[] = [
  { id: "p1", label: "Jute shopping bag", group: "Products" },
  { id: "p2", label: "Jute yarn", group: "Products" },
  { id: "p3", label: "Hessian jute fabric", group: "Products" },
  { id: "c1", label: "Jute Products", group: "Categories", hint: "Category" },
  { id: "s1", label: "Rupsha Jute Mills", group: "Suppliers", hint: "SUP-1001" },
  { id: "p4", label: "Denim fabric", group: "Products" },
  { id: "s2", label: "Meghna Denim", group: "Suppliers", hint: "SUP-1003" },
];

function useSuggest(q: string) {
  const t = q.trim().toLowerCase();
  return t.length < 2 ? [] : SUGGESTIONS.filter((s) => s.label.toLowerCase().includes(t));
}

function SearchDemo() {
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [log, setLog] = useState("");
  const suggestions = useSuggest(q);
  return (
    <DemoSection
      id="ds-search"
      title="Search Box with Suggestions"
      intro="Combobox + grouped listbox (ARIA 1.2) inside a search landmark. Suggestions open on typing (2+ characters), never on focus; Enter picks the active suggestion or searches the text; Esc closes, then clears."
    >
      <div className="max-w-xl">
        <SearchBox
          value={q}
          onValueChange={setQ}
          suggestions={loading ? [] : suggestions}
          loading={loading}
          label="Search products and suppliers"
          showLabel
          placeholder="Search jute bags, denim, leather wallets…"
          onSubmit={(v) => setLog(`Search submitted: ${v}`)}
          onSelectSuggestion={(s) => setLog(`Suggestion chosen: ${s.label}`)}
        />
      </div>
      <Switch label="Suggestions loading" checked={loading} onCheckedChange={setLoading} />
      <ActionLog id="search">{log}</ActionLog>
    </DemoSection>
  );
}

/* ------------------------------------------------------------ Home blocks */
const CATEGORIES = [
  ["Garments & Textiles", "garments-textiles", 412],
  ["Home Textiles", "home-textiles", 1240],
  ["Jute Products", "jute-products", 318],
  ["Leather Goods", "leather-goods", 205],
  ["Footwear", "footwear", 97],
  ["Handicrafts", "handicrafts", 1],
] as const;

function HomeBlocksDemo() {
  const [type, setType] = useState("products");
  const [q, setQ] = useState("");
  const [log, setLog] = useState("");
  const suggestions = useSuggest(q).filter((s) =>
    type === "suppliers" ? s.group === "Suppliers" : s.group !== "Suppliers",
  );
  return (
    <DemoSection
      id="ds-home"
      title="Hero, Section Header, Category Tiles and Strip (WF-001, WF-002)"
      intro="Hero band (charcoal, page h1 on the homepage: here an h2), Products / Suppliers switch, search, popular searches and the trust line. Section headers carry one 'View All' link whose name includes the section title."
    >
      <HeroSearch
        headingLevel={2}
        eyebrow="Verified Bangladeshi manufacturers"
        headline={
          <>
            Source directly from{" "}
            <span className="text-brand-orange">verified Bangladeshi manufacturers</span>
          </>
        }
        subline="Garments, home textiles, jute, leather and more, straight from factories whose documents Tenzen has checked."
        searchType={type}
        onSearchTypeChange={setType}
        search={{
          value: q,
          onValueChange: setQ,
          suggestions,
          label: type === "suppliers" ? "Search suppliers" : "Search products",
          placeholder: "Search jute bags, denim, leather wallets, HS code or spec…",
          onSubmit: (v) => setLog(`Hero search (${type}): ${v}`),
          onSelectSuggestion: (s) => setLog(`Hero suggestion: ${s.label}`),
        }}
        popular={[
          { label: "Jute bags", href: "?q=jute+bags#ds-home" },
          { label: "Denim fabric", href: "?q=denim+fabric#ds-home" },
          { label: "Terry towels", href: "?q=terry+towels#ds-home" },
        ]}
        trustLine="14 verified suppliers · 36 products (counts come from the API)"
        linkComponent={Link}
      />
      <ActionLog id="home">{log}</ActionLog>
      <section aria-labelledby="ds-home-cats" className="flex flex-col gap-4">
        <SectionHeader
          id="ds-home-cats"
          title="Browse by Category"
          subtitle="Launch categories with live product counts."
          action={{ label: "View All", href: "#ds-home" }}
          linkComponent={Link}
        />
        <CardGrid kind="categories" label="Categories">
          {CATEGORIES.map(([name, slug, n]) => (
            <CategoryTile
              key={slug}
              name={name}
              href={`#${slug}`}
              image={img(slug, "")}
              productCount={n}
              linkComponent={Link}
            />
          ))}
        </CardGrid>
        <SubHeading>Compact tiles (sub-categories)</SubHeading>
        <CardGrid kind="categories" label="Sub-categories">
          {["Bath Towels", "Bed Linen", "Kitchen Linen", "Cushion Covers"].map((n, i) => (
            <CategoryTile
              key={n}
              variant="compact"
              name={n}
              href={`#sub-${i}`}
              productCount={12 + i}
              linkComponent={Link}
            />
          ))}
        </CardGrid>
      </section>
      <section aria-labelledby="ds-home-strip" className="flex flex-col gap-4">
        <SectionHeader id="ds-home-strip" title="Recently Viewed" headingLevel={3} />
        <ScrollStrip label="Recently viewed products">
          {PRODUCTS.map((p) => (
            <ProductCard
              key={p.id}
              name={p.name}
              href={`#${p.id}`}
              supplier={p.supplier}
              image={p.image}
              price={{
                minMinor: p.minMinor,
                maxMinor: p.maxMinor,
                currency: "USD",
                unit: p.unit.one,
              }}
              moq={{ quantity: p.moq, unit: p.unit }}
              headingLevel={4}
              linkComponent={Link}
            />
          ))}
        </ScrollStrip>
      </section>
    </DemoSection>
  );
}

/* ---------------------------------------------------------------- Gallery */
const GALLERY = [
  { id: "g1", ...img("jute-products", "Jute bag, front view (sample image)") },
  { id: "g2", ...img("handicrafts", "Jute bag, handle detail (sample image)") },
  { id: "g3", ...img("packaging", "Jute bag, export packing (sample image)") },
  { id: "g4", ...img("home-textiles", "Jute bag, lining (sample image)") },
];

function GalleryDemo() {
  const [state, setState] = useState<DemoState>("default");
  return (
    <DemoSection
      id="ds-gallery"
      title="Image Gallery (WF-006)"
      intro="Previous / next buttons, arrow keys anywhere in the gallery, thumbnails from 768px, swipe and dots on mobile, and a zoom dialog with a 2x toggle. The position is announced politely."
    >
      <StateSwitch
        name="Gallery"
        value={state}
        onChange={setState}
        states={["default", "loading", "empty"]}
      />
      <div className="max-w-xl">
        <ImageGallery
          label="Natural Jute Shopping Bag images"
          images={state === "empty" ? [] : GALLERY}
          loading={state === "loading"}
        />
      </div>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ Tiers */
function TiersDemo() {
  const [qty, setQty] = useState("6000");
  return (
    <DemoSection
      id="ds-tiers"
      title="Price Tier Table (WF-006, WF-007)"
      intro="Quantity range → unit price, sorted by quantity, with the tier for the entered quantity marked in text ('Your quantity')."
    >
      <div className="flex max-w-md flex-col gap-4">
        <FormField label="Order quantity (pieces)">
          <Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
        </FormField>
        <PriceTierTable
          currency="USD"
          unit={pieces}
          incoterm="FOB"
          quantity={Number(qty.replace(/,/g, "")) || null}
          tiers={[
            { minQty: 10000, maxQty: null, unitPriceMinor: 120 },
            { minQty: 1000, maxQty: 4999, unitPriceMinor: 165 },
            { minQty: 5000, maxQty: 9999, unitPriceMinor: 145 },
          ]}
        />
      </div>
    </DemoSection>
  );
}

/* ------------------------------------------------------------- Sticky bar */
function StickyBarDemo() {
  const [saved, setSaved] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [log, setLog] = useState("");
  const actions = [
    {
      id: "save",
      label: "Save Natural Jute Shopping Bag",
      iconOnly: true,
      pressed: saved,
      icon: <Heart size={20} className={saved ? "fill-ink" : undefined} />,
      onClick: () => {
        setSaved((s) => !s);
        setLog(saved ? "Removed from saved" : "Saved");
      },
    },
    {
      id: "inquiry",
      label: "Send Inquiry",
      variant: "primary" as const,
      onClick: () => setLog("Send Inquiry"),
    },
    {
      id: "quote",
      label: "Request Quote",
      variant: "outline" as const,
      onClick: () => setLog("Request Quote"),
    },
  ];
  return (
    <DemoSection
      id="ds-sticky"
      title="Mobile Sticky Action Bar (WF-007)"
      intro="[Save] [Send Inquiry] [Request Quote] (CTO D3; Request Quote follows the server-computed actions on the PDP). 48px buttons, at most one orange button (extra primaries render as outline), safe-area padding. Pinned to the bottom below 768px only."
    >
      <StickyActionBar
        position="static"
        actions={actions}
        summary={
          <>
            <span className="t-body-strong text-ink">$1.20 – $1.65</span> / Piece · MOQ 1,000 Pieces
          </>
        }
      />
      <Switch
        label="Pin the bar to the viewport (mobile preview)"
        checked={pinned}
        onCheckedChange={setPinned}
      />
      {pinned ? (
        <StickyActionBar label="Pinned product actions" actions={actions} linkComponent={Link} />
      ) : null}
      <ActionLog id="sticky">{log}</ActionLog>
      <Button variant="outline" onClick={() => setLog("")}>
        Clear Log
      </Button>
    </DemoSection>
  );
}

/* ------------------------------------------------------------ Trust panel */
const TRUST_TIMELINE: TimelineEntry[] = [
  {
    id: "v1",
    action: "Registered on Tenzen",
    actor: "Rupsha Jute Mills",
    at: "2026-01-03T09:00:00Z",
  },
  {
    id: "v2",
    action: "Documents verified: Verified",
    actor: "Verification team",
    at: "2026-01-08T09:00:00Z",
  },
  {
    id: "v3",
    action: "ERC verified: Verified Exporter",
    actor: "Verification team",
    at: "2026-01-12T09:00:00Z",
    current: true,
  },
];

function TrustDemo() {
  const [state, setState] = useState<DemoState>("default");
  return (
    <DemoSection
      id="ds-trust"
      title="Trust Panel (WF-009, WF-006 rail)"
      intro="Verification badge, key facts, response metrics (— while off), verified company documents as badges only (BR-FILE-07) and the verification timeline from decided cases. Unverified suppliers get the grey notice (BR-VER-15)."
    >
      <StateSwitch name="Trust timeline" value={state} onChange={setState} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <TrustPanel
          supplierName="Rupsha Jute Mills"
          supplierId="SUP-1001"
          verificationLevel="verified_exporter"
          facts={[
            { label: "Established", value: "2004" },
            { label: "Employees", value: "500–999" },
          ]}
          metrics={{ responseRate: null, responseTime: null, onTimeDelivery: null }}
          verifiedDocuments={["Trade licence", "Export Registration Certificate (ERC)"]}
          timeline={state === "empty" ? [] : TRUST_TIMELINE}
          timelineLoading={state === "loading"}
          {...(state === "error"
            ? {
                timelineError: "We couldn't load the verification timeline.",
                onRetryTimeline: () => setState("default"),
              }
            : {})}
          criteriaHref="#ds-trust"
          linkComponent={Link}
        />
        <TrustPanel supplierName="Tangail Weavers Co-op" verificationLevel="unverified" />
      </div>
    </DemoSection>
  );
}
