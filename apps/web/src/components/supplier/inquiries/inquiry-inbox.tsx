"use client";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Button,
  cn,
  FormField,
  IconButton,
  InboxList,
  Input,
  Select,
  type InboxItem,
} from "@tenzen/ui";
import Link from "@/components/link";
import { SessionExpired } from "@/components/supplier/states";
import {
  describeFailure,
  listInquiries,
  type ApiFailure,
  type SupplierInquiryPage,
  type SupplierInquirySummary,
} from "./api";
import { inboxHref, INQUIRY_TABS, LIST_PATH, threadHref, type InboxView } from "./labels";

const PAGE = 20;
const EVERYONE = "everyone";

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: SupplierInquirySummary[]; nextCursor: string | null };

const toItem = (r: SupplierInquirySummary): InboxItem => ({
  id: r.id,
  status: r.status,
  counterparty: { name: r.buyer.companyName },
  product: r.product ? { name: r.product.name } : null,
  lastMessage: r.lastMessage,
  unreadCount: r.unreadCount,
  quoteRequested: r.quoteRequested,
  timing: r.timing,
  assignedTo: r.assignedTo,
  lastMessageAt: r.lastMessageAt,
  updatedAt: r.updatedAt,
});

/**
 * The inbox pane of WF-044 (SINQ-01; spec 05 §7, the buyer's split layout): tabs All / Unread / Awaiting reply /
 * Replied / Closed as links with the server's badge counts, the assignee filter (everyone, me, unassigned or a team
 * member, BR-INQ-10), search by inquiry id, product or buyer, and the DS `InboxList` with the 24 h reply chip from
 * `timing.replyDueAt` (BR-INQ-11), unread counts and the assignee. The response rate shows only when the server
 * returns one (FF_SUPPLIER_METRICS, B-23). Used full width on `/supplier/inquiries` and as the left pane of
 * `/supplier/inquiries/:id`, where the open thread is marked current. `reloadKey` refetches quietly.
 */
export function InquiryInbox({
  view,
  members,
  meId,
  selectedId = null,
  reloadKey = 0,
  className,
}: {
  view: InboxView;
  members: readonly { id: string; name: string }[];
  meId: string;
  selectedId?: string | null;
  reloadKey?: number;
  className?: string;
}) {
  const router = useRouter();
  const { tab, q, assignee } = view;
  const [res, setRes] = useState<State>({ state: "loading" });
  const [meta, setMeta] = useState<Pick<SupplierInquiryPage, "counts" | "responseRate"> | null>(
    null,
  );
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const seq = useRef(0);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const n = ++seq.current;
    void listInquiries({ tab, q, assignee, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      if (r.ok) setMeta({ counts: r.data.counts, responseRate: r.data.responseRate });
      setRes(
        r.ok
          ? { state: "ready", items: r.data.items, nextCursor: r.data.nextCursor }
          : { state: "error", failure: r },
      );
    });
  }, [tab, q, assignee, tick, reloadKey]);

  const loadMore = async () => {
    if (res.state !== "ready" || !res.nextCursor) return;
    setMore(true);
    const n = seq.current;
    const r = await listInquiries({ tab, q, assignee, cursor: res.nextCursor, limit: PAGE });
    setMore(false);
    if (n !== seq.current || !r.ok) return;
    setRes({
      state: "ready",
      items: [...res.items, ...r.data.items.filter((i) => !res.items.some((x) => x.id === i.id))],
      nextCursor: r.data.nextCursor,
    });
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    router.push(inboxHref({ ...view, q: text.trim() }));
  };

  const assigneeOptions = [
    { value: EVERYONE, label: "Everyone" },
    { value: "me", label: "Assigned to me" },
    { value: "unassigned", label: "Unassigned" },
    ...members.filter((m) => m.id !== meId).map((m) => ({ value: m.id, label: m.name })),
  ];
  // A member id that is no longer on the team still filters (the server matches nothing); keep it selectable.
  if (assignee && !assigneeOptions.some((o) => o.value === assignee))
    assigneeOptions.push({ value: assignee, label: "Former team member" });

  const filtered = tab !== "all" || q !== "" || assignee !== null;
  const tabLabel = INQUIRY_TABS.find((t) => t.tab === tab)?.label ?? "All";
  const next = selectedId ? threadHref(selectedId, view) : inboxHref(view);
  const rate = meta?.responseRate ?? null;

  return (
    <div className={cn("flex min-w-0 flex-col", className)} data-testid="inquiry-inbox">
      <nav aria-label="Inquiry status" data-testid="inquiry-tabs" className="px-4 pt-2">
        <ul className="flex gap-5 overflow-x-auto border-b border-line">
          {INQUIRY_TABS.map((t) => {
            const n = meta ? meta.counts[t.tab] : null;
            return (
              <li key={t.tab} className="shrink-0">
                <Link
                  href={inboxHref({ ...view, tab: t.tab })}
                  aria-current={tab === t.tab ? "page" : undefined}
                  // A11Y-09: one clean name ("All, 2 inquiries"; singular for 1) instead of sr-only fragments.
                  aria-label={
                    n !== null ? `${t.label}, ${n} ${n === 1 ? "inquiry" : "inquiries"}` : undefined
                  }
                  data-testid={`inquiry-tab-${t.tab}`}
                  className={cn(
                    "t-body-strong relative -mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-1 whitespace-nowrap text-ink-muted md:min-h-10",
                    "rounded-t-sm transition-colors duration-(--duration-base) hover:text-ink",
                    "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                    tab === t.tab && "border-brand-orange text-ink",
                  )}
                >
                  {t.label}
                  {n !== null ? (
                    <span
                      aria-hidden="true"
                      className="t-small rounded-pill bg-neutral-100 px-2 text-ink-muted tabular-nums"
                      data-testid={`inquiry-tab-count-${t.tab}`}
                    >
                      {n}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="flex flex-col gap-3 border-b border-line px-4 py-3">
        <form
          role="search"
          aria-label="Search your inquiries"
          onSubmit={search}
          className="flex items-end gap-2"
        >
          <FormField label="Search by inquiry ID, product or buyer" className="min-w-0 flex-1">
            <Input
              type="search"
              name="q"
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              data-testid="inquiry-search"
            />
          </FormField>
          <IconButton
            type="submit"
            variant="secondary"
            label="Search inquiries"
            icon={<Search aria-hidden="true" size={18} />}
          />
        </form>
        <FormField label="Assignee" className="min-w-0">
          <Select
            value={assignee ?? EVERYONE}
            options={assigneeOptions}
            onValueChange={(v) =>
              router.push(inboxHref({ ...view, assignee: v === EVERYONE ? null : v }))
            }
            className="w-full"
          />
        </FormField>
        {rate !== null ? (
          <p className="t-small text-ink-muted" data-testid="inquiry-response-rate">
            Your response rate: <span className="font-semibold text-ink">{Math.round(rate)}%</span>
          </p>
        ) : null}
      </div>

      {res.state === "error" && res.failure.status === 401 ? (
        <div className="p-4">
          <SessionExpired next={next} />
        </div>
      ) : (
        <div
          data-testid={
            res.state === "error"
              ? "load-error"
              : res.state === "ready" && res.items.length === 0
                ? "inquiry-empty"
                : "inquiry-rows"
          }
        >
          <InboxList
            label="Inquiries"
            items={res.state === "ready" ? res.items.map(toItem) : []}
            hrefFor={(id) => threadHref(id, view)}
            selectedId={selectedId}
            viewerSide="supplier"
            showReplyDue
            now={now}
            loading={res.state === "loading"}
            error={res.state === "error" ? describeFailure(res.failure, "load") : null}
            {...(res.state === "error" && res.failure.requestId
              ? { errorRef: res.failure.requestId }
              : {})}
            onRetry={() => {
              setRes({ state: "loading" });
              setTick((t) => t + 1);
            }}
            emptyTitle={
              !filtered
                ? "No inquiries yet"
                : q
                  ? "No inquiries match your search"
                  : tab !== "all"
                    ? `No ${tabLabel.toLowerCase()} inquiries`
                    : "No inquiries for this assignee"
            }
            emptyDescription={
              !filtered
                ? "When a buyer asks about your products or company, the inquiry appears here."
                : q
                  ? "Check the inquiry ID or try another product or buyer name."
                  : "Inquiries matching this view will appear here. Show all to see the rest."
            }
            {...(filtered
              ? {
                  emptyAction: (
                    <Button asChild variant="secondary">
                      <Link href={LIST_PATH}>Show All Inquiries</Link>
                    </Button>
                  ),
                }
              : {})}
            hasMore={res.state === "ready" && !!res.nextCursor}
            onLoadMore={() => void loadMore()}
            loadingMore={more}
            linkComponent={Link}
          />
        </div>
      )}
    </div>
  );
}
