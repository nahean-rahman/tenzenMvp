"use client";
// WF-063 Product moderation queue (MOD-01): tabs All pending / New listings / Edits (+ Appeals via MOD-08 while
// FF_MODERATION_APPEALS is on), search, category and flag filters, oldest first (BR-PRD-16; Priority sort and column
// only with FF_MODERATION_PRIORITY, BR-PRD-21). Moderators (admin.moderation.decide) get quick Approve / Reject;
// everyone else with view access reads the queue.
import Link from "next/link";
import { focusAfter, pickShown } from "@/lib/focus-after";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CircleCheckBig, CircleX, Search } from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  CursorPagination,
  DataTable,
  EmptyState,
  FormField,
  IconButton,
  Input,
  RecordId,
  StatusBadge,
  Select,
  Tabs,
  useToast,
  type Column,
} from "@tenzen/ui";
import {
  approveProduct,
  describeFailure,
  listAppeals,
  moderationQueue,
  publicCategories,
  rejectProduct,
  type ModerationAppeal,
  type ModerationQueueItem,
  type ModerationQueueQuery,
} from "../common/api";
import { ListSkeleton, LoadFailure, PageHeader, SEVERITY, ageText, shortDate, useResource } from "../common/ui";
import { KIND_LABEL, REASON_LABEL, RejectDialog } from "./shared";

/** BR-PRD-16: moderation turnaround target (spec 01 success metrics). */
const MODERATION_TARGET_HOURS = 24;

type TabKey = "all" | "new" | "edit" | "appeals";

export function ModerationQueueScreen({
  canDecide,
  priorityOn,
  appealsOn,
  initialTab,
}: {
  canDecide: boolean;
  priorityOn: boolean;
  appealsOn: boolean;
  initialTab: string | undefined;
}) {
  const router = useRouter();
  const tabs: { value: TabKey; label: string }[] = [
    { value: "all", label: "All pending" },
    { value: "new", label: "New listings" },
    { value: "edit", label: "Edits" },
    ...(appealsOn ? [{ value: "appeals" as const, label: "Appeals" }] : []),
  ];
  const [tab, setTab] = useState<TabKey>(tabs.find((t) => t.value === initialTab)?.value ?? "all");
  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="moderation-queue">
      <PageHeader title="Product Moderation Queue" subtitle="Listings waiting for review before going live." />
      <Tabs
        label="Queue"
        value={tab}
        onValueChange={(v) => {
          setTab(v as TabKey);
          router.replace(v === "all" ? "/admin/moderation" : `/admin/moderation?tab=${v}`, { scroll: false });
        }}
        items={tabs.map((t) => ({
          value: t.value,
          label: t.label,
          content:
            t.value === "appeals" ? (
              <AppealsPanel />
            ) : (
              <QueuePanel
                kind={t.value === "all" ? undefined : t.value}
                canDecide={canDecide}
                priorityOn={priorityOn}
              />
            ),
        }))}
      />
    </div>
  );
}

function QueuePanel({
  kind,
  canDecide,
  priorityOn,
}: {
  kind: "new" | "edit" | undefined;
  canDecide: boolean;
  priorityOn: boolean;
}) {
  const toast = useToast();
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState("any");
  const [flag, setFlag] = useState<"any" | "flagged" | "clean">("any");
  const [sort, setSort] = useState<NonNullable<ModerationQueueQuery["sort"]>>(priorityOn ? "priority" : "oldest");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [approving, setApproving] = useState<ModerationQueueItem | null>(null);
  const [rejecting, setRejecting] = useState<ModerationQueueItem | null>(null);

  const cats = useResource(() => publicCategories(), []);
  const categoryOptions = useMemo(() => {
    const out = [{ value: "any", label: "All categories" }];
    if (cats.res.state === "ready") {
      for (const c of cats.res.data.items) {
        out.push({ value: c.id, label: c.name });
        for (const ch of c.children ?? []) out.push({ value: ch.id, label: `${c.name} › ${ch.name}` });
      }
    }
    return out;
  }, [cats.res]);

  const { res, reload } = useResource(
    () =>
      moderationQueue({
        kind,
        q: q || undefined,
        categoryId: categoryId === "any" ? undefined : categoryId,
        flagged: flag === "any" ? undefined : flag === "flagged",
        sort,
        cursor,
      }),
    [kind, q, categoryId, flag, sort, cursor],
  );
  const filtered = q !== "" || categoryId !== "any" || flag !== "any";
  const resetPage = () => setCursors([undefined]);
  const clear = () => {
    setDraftQ("");
    setQ("");
    setCategoryId("any");
    setFlag("any");
    resetPage();
  };

  const columns = useMemo<Column<ModerationQueueItem>[]>(
    () => [
      {
        id: "product",
        header: "Product",
        hideable: false,
        mobile: "title",
        cell: (p) => (
          <span className="flex min-w-0 flex-col">
            <Link
              href={`/admin/moderation/${p.productId}`}
              className="t-body-strong text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline"
              data-testid="queue-product-link"
            >
              {p.name}
            </Link>
            <RecordId id={p.productId} className="text-ink-muted" />
          </span>
        ),
      },
      { id: "supplier", header: "Supplier", mobile: "field", cell: (p) => p.supplier.name },
      { id: "category", header: "Category", cell: (p) => p.category.name },
      {
        id: "reason",
        header: "Reason",
        mobile: "field",
        cell: (p) => (
          <span className="flex flex-col">
            <span>{KIND_LABEL[p.kind]}</span>
            {p.flags.length ? (
              <span className="t-small text-ink-muted">
                Auto-flag: {p.flags[0]!.label}
                {p.flags.length > 1 ? ` (+${p.flags.length - 1})` : ""}
              </span>
            ) : null}
          </span>
        ),
      },
      ...(priorityOn
        ? [
            {
              id: "priority",
              header: "Priority",
              mobile: "field" as const,
              cell: (p: ModerationQueueItem) =>
                p.priority === "high" ? <Badge tone="error">High</Badge> : <Badge tone="neutral">Normal</Badge>,
            },
          ]
        : [
            {
              id: "flags",
              header: "Flags",
              mobile: "field" as const,
              // A zero count is left blank rather than a "None" badge (UX-14).
              cell: (p: ModerationQueueItem) =>
                p.flags.length ? (
                  <Badge tone={SEVERITY[p.flags[0]!.severity]?.tone ?? "warning"}>
                    {p.flags.length} {p.flags.length === 1 ? "flag" : "flags"}
                  </Badge>
                ) : null,
            },
          ]),
      {
        // Every queue item waits for review; the badge gives mobile cards their status (UX-14).
        id: "status",
        header: "Status",
        mobile: "status",
        cell: () => <StatusBadge domain="product" status="pending_review" />,
      },
      {
        id: "waiting",
        header: "Waiting",
        align: "right",
        // BR-PRD-16: the age is shown against the 24 h turnaround target, on desktop rows and mobile cards (QA M1).
        mobile: "field",
        // No sr-only text here: absolutely positioned helpers inside the scrolling table widen the page (spec 10).
        cell: (p) => (
          <span className="inline-flex flex-wrap items-center justify-end gap-2">
            <time dateTime={p.submittedAt} title={`Submitted ${shortDate(p.submittedAt)}`} data-testid="queue-age">
              {ageText(p.ageHours)}
            </time>
            {p.ageHours >= MODERATION_TARGET_HOURS ? (
              <Badge tone="warning" data-testid="queue-over-target">
                Over 24h target
              </Badge>
            ) : null}
          </span>
        ),
      },
    ],
    [priorityOn],
  );

  // A11Y-03: the decided row leaves the queue, so focus moves to the row that takes its place (its Review link), or
  // to the queue heading when the list is now empty.
  const refocusFrom = (productId: string) => {
    const i = res.state === "ready" ? Math.max(0, res.data.items.findIndex((x) => x.productId === productId)) : 0;
    focusAfter(() => pickShown('[data-testid="queue-review"]', i, "h1"));
  };

  return (
    <div className="flex flex-col gap-4">
      <form
        role="search"
        aria-label="Filter the queue"
        className="grid gap-3 rounded-lg border border-line bg-surface p-4 @2xl:grid-cols-2 @5xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto] @5xl:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draftQ.trim());
          resetPage();
        }}
      >
        <FormField label="Search" className="min-w-0">
          <Input
            type="search"
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="Search product name or PRD ID"
            prefix={<Search aria-hidden="true" size={16} />}
            data-testid="queue-search"
          />
        </FormField>
        <FormField label="Category">
          <Select
            options={categoryOptions}
            value={categoryId}
            onValueChange={(v) => {
              setCategoryId(v);
              resetPage();
            }}
          />
        </FormField>
        <FormField label="Flag">
          <Select
            options={[
              { value: "any", label: "Any" },
              { value: "flagged", label: "Auto-flagged" },
              { value: "clean", label: "Not flagged" },
            ]}
            value={flag}
            onValueChange={(v) => {
              setFlag(v as typeof flag);
              resetPage();
            }}
          />
        </FormField>
        <FormField label="Sort">
          <Select
            options={[
              ...(priorityOn ? [{ value: "priority", label: "Priority, then oldest" }] : []),
              { value: "oldest", label: "Oldest first" },
              { value: "newest", label: "Newest first" },
            ]}
            value={sort}
            onValueChange={(v) => {
              setSort(v as typeof sort);
              resetPage();
            }}
          />
        </FormField>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {res.state === "loading" ? (
        <ListSkeleton label="Loading the moderation queue" columns={6} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the moderation queue"
          next="/admin/moderation"
        />
      ) : (
        <>
          <DataTable
            label="Products waiting for review"
            tableFrom="3xl"
            mobileFieldLimit={4}
            columns={columns}
            rows={res.data.items}
            getRowId={(p) => p.productId}
            getRowLabel={(p) => p.name}
            columnToggle={false}
            maxHeightClass="max-h-none"
            rowActions={(p) => (
              <div className="flex items-center justify-end gap-1">
                <Button asChild variant="outline" size="sm">
                  <Link href={`/admin/moderation/${p.productId}`} aria-label={`Review ${p.name}`} data-testid="queue-review">
                    Review
                  </Link>
                </Button>
                {canDecide && p.kind !== "appeal" ? (
                  <>
                    <IconButton
                      label={`Quick approve ${p.name}`}
                      icon={<CircleCheckBig size={18} />}
                      size="sm"
                      onClick={() => setApproving(p)}
                      data-testid="quick-approve"
                    />
                    <IconButton
                      label={`Quick reject ${p.name}`}
                      icon={<CircleX size={18} />}
                      size="sm"
                      onClick={() => setRejecting(p)}
                      data-testid="quick-reject"
                    />
                  </>
                ) : null}
              </div>
            )}
            empty={
              filtered ? (
                <EmptyState
                  title="No listings match these filters"
                  description="Try another category or flag filter, or clear the filters."
                  action={
                    <Button variant="outline" onClick={clear} data-testid="clear-filters">
                      Clear Filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  title="The queue is clear"
                  description="New and edited listings appear here as suppliers submit them."
                />
              )
            }
          />
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
              summary={`Page ${cursors.length}`}
            />
          ) : null}
        </>
      )}
      <ConfirmDialog
        open={approving !== null}
        onOpenChange={(o) => !o && setApproving(null)}
        title={approving ? `Approve ${approving.productId}?` : "Approve listing?"}
        description={
          approving?.flags.length
            ? `${approving.name} has ${approving.flags.length} open rule flag(s). Approving publishes it now; open Review to check the flags first.`
            : `${approving?.name ?? "The listing"} goes live on the marketplace and the supplier is told.`
        }
        confirmLabel="Approve Listing"
        onConfirm={async () => {
          if (!approving) return;
          const r = await approveProduct(approving.productId);
          if (!r.ok) throw new Error(describeFailure(r));
          toast.toast({ tone: "success", title: `${approving.productId} approved`, description: "The supplier was told." });
          refocusFrom(approving.productId);
          await reload({ quiet: true });
        }}
      />
      <RejectDialog
        open={rejecting !== null}
        onOpenChange={(o) => !o && setRejecting(null)}
        productLabel={rejecting?.productId ?? "listing"}
        onReject={async (body) => {
          if (!rejecting) return null;
          const r = await rejectProduct(rejecting.productId, body);
          if (!r.ok) return r;
          toast.toast({
            tone: "success",
            title: `${rejecting.productId} rejected`,
            description: `Reason: ${REASON_LABEL[body.reasonCode as keyof typeof REASON_LABEL]}. The supplier was told.`,
          });
          refocusFrom(rejecting.productId);
          await reload({ quiet: true });
          return null;
        }}
      />
    </div>
  );
}

function AppealsPanel() {
  const [status, setStatus] = useState<ModerationAppeal["status"]>("open");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const { res, reload } = useResource(() => listAppeals({ status, cursor }), [status, cursor]);
  const columns: Column<ModerationAppeal>[] = [
    {
      id: "product",
      header: "Product",
      hideable: false,
      mobile: "title",
      cell: (a) => (
        <span className="flex flex-col">
          <Link href={`/admin/moderation/${a.product.id}`} className="t-body-strong text-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline">
            {a.product.name}
          </Link>
          <RecordId id={a.product.id} className="text-ink-muted" />
        </span>
      ),
    },
    { id: "supplier", header: "Supplier", mobile: "field", cell: (a) => a.supplier.name },
    {
      id: "original",
      header: "Original reason",
      mobile: "field",
      cell: (a) => (a.originalReason ? (REASON_LABEL[a.originalReason as keyof typeof REASON_LABEL] ?? a.originalReason) : "—"),
    },
    { id: "submitted", header: "Submitted", cell: (a) => shortDate(a.createdAt) },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (a) => (
        <Badge tone={a.status === "open" ? "info" : a.status === "overturned" ? "success" : "neutral"}>
          {a.status === "open" ? "Open" : a.status === "overturned" ? "Overturned" : "Upheld"}
        </Badge>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-4" data-testid="appeals">
      <div className="rounded-lg border border-line bg-surface p-4">
        <FormField label="Appeal status" className="@2xl:w-64">
          <Select
            options={[
              { value: "open", label: "Open" },
              { value: "upheld", label: "Upheld" },
              { value: "overturned", label: "Overturned" },
            ]}
            value={status}
            onValueChange={(v) => {
              setStatus(v as ModerationAppeal["status"]);
              setCursors([undefined]);
            }}
          />
        </FormField>
      </div>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading appeals" columns={5} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="moderation appeals" next="/admin/moderation?tab=appeals" />
      ) : (
        <>
          <DataTable
            label="Moderation appeals"
            columns={columns}
            rows={res.data.items}
            getRowId={(a) => a.id}
            getRowLabel={(a) => a.product.name}
            columnToggle={false}
            maxHeightClass="max-h-none"
            rowActions={(a) => (
              <Button asChild variant="outline" size="sm">
                <Link href={`/admin/moderation/${a.product.id}`} aria-label={`Review appeal for ${a.product.name}`}>
                  Review
                </Link>
              </Button>
            )}
            empty={
              <EmptyState
                title={status === "open" ? "No open appeals" : `No ${status} appeals`}
                description="Suppliers can appeal a rejection once; open appeals appear here."
              />
            }
          />
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
              summary={`Page ${cursors.length}`}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
