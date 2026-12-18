"use client";
import { MoreHorizontal, Package, Pencil, Plus, Search, Upload, Wrench } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  CursorPagination,
  DataTable,
  DateText,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  RecordId,
  Select,
  StatusBadge,
  Tooltip,
  cn,
  useToast,
  type Column,
  tapTarget,
} from "@tenzen/ui";
import {
  bulkProducts,
  getCategoryTree,
  listProducts,
  type ApiFailure,
  type CategoryNode,
  type ProductList as ListData,
  type ProductListItem,
  type ProductStatus,
} from "../api";
import { LoadFailure, PageSkeleton } from "../states";
import {
  ACTION_LABELS,
  productFailure,
  rowActionsFor,
  useProductActions,
  type RowAction,
} from "./actions";
import { STATUS_TABS, priceRange, qty, reasonLabel } from "./copy";

const NEXT = "/supplier/products";
const PAGE = 20;
type Sort = "updated_desc" | "created_desc" | "name_asc";
const SORTS: { value: Sort; label: string }[] = [
  { value: "updated_desc", label: "Recently updated" },
  { value: "created_desc", label: "Newest first" },
  { value: "name_asc", label: "Name A to Z" },
];

/** Flattens the category tree into "Parent › Child" options (product categories may sit at any level). */
export function categoryOptions(nodes: readonly CategoryNode[], prefix = ""): { value: string; label: string }[] {
  return nodes.flatMap((n) => {
    const label = prefix ? `${prefix} › ${n.name}` : n.name;
    return [{ value: n.id, label }, ...categoryOptions(n.children ?? [], label)];
  });
}

type Load = { state: "loading" } | { state: "ready"; data: ListData } | { state: "error"; failure: ApiFailure };

/**
 * WF-038 Product Management List (PRD-01, PRD-05..11). Tabs with counts, search + category + sort filters, bulk
 * archive / submit (Owner, Manager: supplier.products.manage), row actions per role, rejected rows with the reason
 * and a Fix and Resubmit link.
 */
export function ProductList({
  canWrite,
  canManage,
  importEnabled,
  initialStatus,
}: {
  canWrite: boolean;
  canManage: boolean;
  importEnabled: boolean;
  initialStatus: ProductStatus | null;
}) {
  const toast = useToast();
  const [status, setStatus] = useState<ProductStatus | "all">(initialStatus ?? "all");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("all");
  const [sort, setSort] = useState<Sort>("updated_desc");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<"archive" | "submit" | null>(null);
  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);
  const seq = useRef(0);
  const cursor = cursors[cursors.length - 1];

  const queryKey = JSON.stringify([status, categoryId, search, sort, cursor ?? null, tick]);
  const refreshing = load.state === "ready" && loadedKey !== queryKey;
  const fetchPage = useCallback(
    async (key: string) => {
      const n = ++seq.current;
      const r = await listProducts({
        ...(status !== "all" ? { status } : {}),
        ...(categoryId !== "all" ? { categoryId } : {}),
        ...(search ? { q: search } : {}),
        sort,
        ...(cursor ? { cursor } : {}),
        limit: PAGE,
      });
      if (n !== seq.current) return;
      setLoadedKey(key);
      setLoad(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
    },
    [status, categoryId, search, sort, cursor],
  );

  useEffect(() => {
    void fetchPage(queryKey);
  }, [fetchPage, queryKey]);

  useEffect(() => {
    void getCategoryTree().then((r) => {
      if (r.ok) setCategories(categoryOptions(r.data.items));
    });
  }, []);

  const resetPaging = () => {
    setCursors([undefined]);
    setSelected(new Set());
  };
  const reload = () => {
    setSelected(new Set());
    setTick((t) => t + 1);
  };

  const { run, busy, dialog } = useProductActions(() => reload());

  const filtered = status !== "all" || categoryId !== "all" || search !== "";
  const clearFilters = () => {
    setStatus("all");
    setCategoryId("all");
    setQ("");
    setSearch("");
    resetPaging();
  };

  const columns = useMemo<Column<ProductListItem>[]>(
    () => [
      {
        id: "product",
        header: "Product",
        mobile: "title",
        hideable: false,
        cell: (p) => (
          <div className="flex min-w-0 items-center gap-3">
            {p.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- served by the app's file route
              <img
                src={p.thumbnailUrl}
                alt=""
                className="size-10 shrink-0 rounded-md border border-line object-cover"
              />
            ) : (
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-ink-muted"
              >
                <Package size={20} />
              </span>
            )}
            <div className="min-w-0 flex-1 @2xl:min-w-44">
              <Link
                href={`/supplier/products/${encodeURIComponent(p.id)}`}
                className={`t-body-strong block rounded-sm break-words text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent ${tapTarget}`}
                data-testid="product-link"
              >
                {p.name}
              </Link>
              <span className="t-small flex flex-wrap gap-x-2 text-ink-muted">
                <RecordId id={p.id} className="text-ink-muted" />
                {p.sku ? <span>SKU {p.sku}</span> : null}
              </span>
              {/* UX-24: the update date sits under the name, so the table fits 1280 px without the actions
                  column covering Status (the Updated column is still in the Columns menu). */}
              <span className="t-small block text-ink-muted" data-testid="product-updated">
                Updated <DateText value={p.updatedAt} className="whitespace-nowrap" />
              </span>
            </div>
          </div>
        ),
      },
      {
        id: "category",
        header: "Category",
        mobile: "field",
        // Narrow (wraps to two lines) so the product name keeps the room (UX-24).
        cell: (p) => <span className="block @4xl:max-w-28">{p.category.name}</span>,
      },
      {
        id: "price",
        header: "Price",
        mobile: "field",
        cell: (p) => (
          <span className="whitespace-nowrap tabular-nums">{priceRange(p.priceMin, p.priceMax) ?? "Not set"}</span>
        ),
      },
      {
        id: "moq",
        header: "MOQ",
        mobile: "field",
        cell: (p) => (
          <span className="whitespace-nowrap">{p.moq ? `${qty(p.moq)} ${p.unit ?? ""}`.trim() : "Not set"}</span>
        ),
      },
      {
        id: "status",
        header: "Status",
        mobile: "status",
        hideable: false,
        cell: (p) => (
          <div
            // UX-24: wide enough for the longest badge ("Changes Requested"); the reason is clamped to 2 lines
            // with the full text in a tooltip.
            className="flex min-w-0 flex-col items-start gap-1 @4xl:w-40"
            data-testid="product-status"
            data-status={p.status}
          >
            <StatusBadge domain="product" status={p.status} />
            {p.hasPendingRevision ? (
              <span className="t-small text-ink-muted">Changes not yet live</span>
            ) : null}
            {p.status === "rejected" && p.rejectionReason ? (
              <Tooltip content={reasonLabel(p.rejectionReason)}>
                <span
                  tabIndex={0}
                  className="t-small line-clamp-2 rounded-sm text-error-strong focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                  data-testid="product-rejection"
                >
                  {reasonLabel(p.rejectionReason)}
                </span>
              </Tooltip>
            ) : null}
          </div>
        ),
      },
      {
        id: "stats",
        header: "Views / Inquiries (30d)",
        defaultHidden: true,
        cell: (p) => (
          <span className="tabular-nums">
            {qty(p.views30d)} / {qty(p.inquiries30d)}
          </span>
        ),
      },
      {
        id: "updated",
        header: "Updated",
        defaultHidden: true,
        cell: (p) => <DateText value={p.updatedAt} className="whitespace-nowrap" />,
      },
    ],
    [],
  );

  const rowActions = (p: ProductListItem) => {
    const a = rowActionsFor(p.status, { write: canWrite, manage: canManage });
    const fix = canWrite && (p.status === "rejected" || p.status === "changes_requested");
    return (
      <div className="flex items-center justify-end gap-1">
        {fix ? (
          <Button asChild variant="secondary" size="sm" iconLeft={<Wrench aria-hidden="true" size={14} />}>
            <Link href={`/supplier/products/${encodeURIComponent(p.id)}/edit`}>
              Fix and Resubmit<span className="sr-only"> {p.name}</span>
            </Link>
          </Button>
        ) : a.edit ? (
          <Button asChild variant="ghost" size="sm" iconLeft={<Pencil aria-hidden="true" size={14} />}>
            <Link href={`/supplier/products/${encodeURIComponent(p.id)}/edit`}>
              Edit<span className="sr-only"> {p.name}</span>
            </Link>
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={`More actions for ${p.name}`}
              icon={<MoreHorizontal size={16} />}
              variant="ghost"
              size="sm"
              aria-busy={busy?.endsWith(`:${p.id}`) || undefined}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem asChild>
              <Link href={`/supplier/products/${encodeURIComponent(p.id)}`}>View Details & History</Link>
            </DropdownMenuItem>
            {a.actions.map((act: RowAction) => (
              <DropdownMenuItem
                key={act}
                danger={act === "delete" || act === "archive"}
                onSelect={() => void run(act, p)}
              >
                {ACTION_LABELS[act]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const runBulk = async () => {
    if (!bulk) return;
    const ids = [...selected];
    const r = await bulkProducts(bulk, ids);
    if (!r.ok) throw new Error(productFailure(r, bulk === "archive" ? "archive these products" : "submit these products"));
    const failed = r.data.results.filter((x) => !x.ok);
    const done = r.data.results.length - failed.length;
    const verb = bulk === "archive" ? "archived" : "sent for review";
    if (failed.length === 0) {
      toast.toast({ tone: "success", title: `${done} ${done === 1 ? "product" : "products"} ${verb}` });
    } else {
      toast.toast({
        tone: done > 0 ? "warning" : "error",
        title: `${done} of ${r.data.results.length} ${verb}`,
        description: failed
          .slice(0, 3)
          .map((f) => `${f.id}: ${f.error?.message ?? "not possible"}`)
          .join(" "),
      });
    }
    reload();
  };

  if (load.state === "loading") return <PageSkeleton label="Loading your products" cards={2} />;
  if (load.state === "error") {
    return (
      <LoadFailure
        failure={load.failure}
        onRetry={() => {
          setLoad({ state: "loading" });
          setTick((t) => t + 1);
        }}
        resource="your products"
        next={NEXT}
        exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
      />
    );
  }
  const { items, counts, nextCursor } = load.data;
  const none = counts.all === 0;

  return (
    <div className="flex flex-col gap-6" data-testid="product-list">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="t-h1 text-ink">Products</h1>
          <p className="t-body text-ink-muted" data-testid="product-summary">
            {qty(counts.all)} {counts.all === 1 ? "listing" : "listings"} · {qty(counts.approved)} live in
            the marketplace.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {importEnabled && canManage ? (
            <Button asChild variant="secondary" iconLeft={<Upload aria-hidden="true" size={16} />}>
              <Link href="/supplier/products/import" data-testid="product-bulk-upload">
                Bulk Upload
              </Link>
            </Button>
          ) : null}
          {canWrite ? (
            <Button asChild variant="primary" iconLeft={<Plus aria-hidden="true" size={16} />}>
              <Link href="/supplier/products/new" data-testid="product-add">
                Add Product
              </Link>
            </Button>
          ) : null}
        </div>
      </header>

      {none ? (
        <div data-testid="product-empty">
          <EmptyState
            headingLevel={2}
            icon={<Package size={24} />}
            title="No products yet"
            description={
              canWrite
                ? "Add your first product. It goes live once moderation approves it."
                : "Your team hasn't added any products yet."
            }
            {...(canWrite
              ? {
                  action: (
                    <Button asChild variant="primary">
                      <Link href="/supplier/products/new">Add Your First Product</Link>
                    </Button>
                  ),
                }
              : {})}
          />
        </div>
      ) : (
        <>
          <nav aria-label="Filter by status" className="-mx-1 overflow-x-auto">
            <ul className="flex min-w-max gap-1 border-b border-line px-1">
              {STATUS_TABS.map((t) => {
                const active = status === t.value;
                return (
                  <li key={t.value}>
                    <button
                      type="button"
                      aria-pressed={active}
                      data-testid={`product-tab-${t.value}`}
                      onClick={() => {
                        setStatus(t.value);
                        resetPaging();
                      }}
                      className={cn(
                        "t-body-strong -mb-px inline-flex min-h-11 items-center gap-1 rounded-t-md border-b-2 px-3 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                        active
                          ? "border-brand-orange text-ink"
                          : "border-transparent text-ink-muted hover:text-ink",
                      )}
                    >
                      {t.label}
                      <span className="tabular-nums">({qty(counts[t.value])})</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          <form
            role="search"
            aria-label="Search products"
            className="grid grid-cols-1 gap-3 @2xl:grid-cols-[minmax(0,1fr)_220px_200px]"
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(q.trim());
              resetPaging();
            }}
          >
            <Input
              type="search"
              aria-label="Search by name, SKU or PRD ID"
              placeholder="Search by name, SKU or PRD ID"
              prefix={<Search aria-hidden="true" size={16} />}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                if (e.target.value === "" && search) {
                  setSearch("");
                  resetPaging();
                }
              }}
              onBlur={() => {
                if (q.trim() !== search) {
                  setSearch(q.trim());
                  resetPaging();
                }
              }}
              data-testid="product-search"
            />
            <Select
              aria-label="Category"
              name="category"
              options={[{ value: "all", label: "All categories" }, ...categories]}
              value={categoryId}
              onValueChange={(v) => {
                setCategoryId(v);
                resetPaging();
              }}
            />
            <Select
              aria-label="Sort"
              name="sort"
              options={SORTS}
              value={sort}
              onValueChange={(v) => {
                setSort(v as Sort);
                resetPaging();
              }}
            />
          </form>

          <DataTable
            tableFrom="4xl"
            // Positioned cells keep the visually hidden labels inside the table's scroll area (they would otherwise
            // widen the page at 768 px; DataTable's scroll wrapper isn't a containing block).
            className="[&_td]:relative [&_td]:px-2.5 [&_th]:relative [&_th]:px-2.5 [&_tr>*:last-child]:sticky [&_tr>*:last-child]:right-0 [&_tr>td:last-child]:bg-surface [&_tr>th:last-child]:bg-slate-teal-25"
            // 20 rows a page: the page scrolls, not a nested box (UX-8). Status + rejection reason sit under the
            // title on mobile cards so the name keeps the card width at 375 px (UX-1).
            maxHeightClass=""
            mobileStatus="below"
            label="Products"
            columns={columns}
            rows={items}
            getRowId={(p) => p.id}
            getRowLabel={(p) => p.name}
            manualSort
            loading={refreshing}
            selectable={canManage}
            selectedIds={selected}
            onSelectedIdsChange={setSelected}
            bulkActions={() => (
              <>
                <Button size="sm" variant="secondary" onClick={() => setBulk("submit")} data-testid="bulk-submit">
                  Submit for Review
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setBulk("archive")} data-testid="bulk-archive">
                  Archive
                </Button>
              </>
            )}
            rowActions={rowActions}
            empty={
              <div data-testid="product-filtered-empty">
                <EmptyState
                  headingLevel={2}
                  title={filtered ? "No products match these filters" : "Nothing here yet"}
                  description={
                    filtered
                      ? "Try another status, category or search term."
                      : "Products appear here as you add them."
                  }
                  action={
                    <Button variant="secondary" onClick={clearFilters}>
                      Clear Filters
                    </Button>
                  }
                />
              </div>
            }
          />
          {cursors.length > 1 || nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!nextCursor}
              loading={refreshing}
              onPrev={() => {
                setCursors((c) => c.slice(0, -1));
                setSelected(new Set());
              }}
              onNext={() => {
                if (nextCursor) setCursors((c) => [...c, nextCursor]);
                setSelected(new Set());
              }}
              summary={`Page ${cursors.length}`}
            />
          ) : null}
        </>
      )}

      {dialog}
      <ConfirmDialog
        open={bulk !== null}
        onOpenChange={(o) => !o && setBulk(null)}
        title={
          bulk === "archive"
            ? `Archive ${selected.size} ${selected.size === 1 ? "product" : "products"}?`
            : `Submit ${selected.size} ${selected.size === 1 ? "product" : "products"} for review?`
        }
        description={
          bulk === "archive"
            ? "Archived products leave the marketplace. Unsent changes are discarded. You can restore them later."
            : "Each product is checked on its own; incomplete ones stay as they are and are listed afterwards."
        }
        confirmLabel={bulk === "archive" ? "Archive Products" : "Submit Products"}
        tone={bulk === "archive" ? "danger" : "default"}
        onConfirm={runBulk}
      />
    </div>
  );
}
