"use client";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, cn, FormField, IconButton, InboxList, Input, type InboxItem } from "@tenzen/ui";
import Link from "@/components/link";
import { SessionExpired } from "@/components/buyer/states";
import { describeFailure } from "@/components/supplier/api";
import {
  listInquiries,
  type ApiFailure,
  type BuyerInquiryPage,
  type BuyerInquiryTab,
  type BuyerInquirySummary,
} from "./api";
import { inboxHref, INQUIRY_TABS, threadHref } from "./labels";

const PAGE = 20;

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: BuyerInquirySummary[]; nextCursor: string | null };

const toItem = (r: BuyerInquirySummary): InboxItem => ({
  id: r.id,
  status: r.status,
  counterparty: {
    name: r.supplier.name,
    logoUrl: r.supplier.logoUrl,
    verificationLevel: r.supplier.verificationLevel,
  },
  product: r.product ? { name: r.product.name } : null,
  lastMessage: r.lastMessage,
  unreadCount: r.unreadCount,
  quoteRequested: r.quoteRequested,
  lastMessageAt: r.lastMessageAt,
  updatedAt: r.updatedAt,
});

/**
 * The inbox pane of WF-019 (INQ-02; spec 04 §8): tabs All / Unread / Awaiting supplier / Replied / Closed as links with
 * the server's badge counts, search by inquiry id, product or supplier, and the DS `InboxList` (other party,
 * verification badge, product, last message, status badge, unread count) with "Load More" by cursor. Used full width on
 * `/buyer/inquiries` and as the left pane of `/buyer/inquiries/:id`, where the open thread is marked current.
 * `reloadKey` refetches quietly (after the thread is read or a message is sent).
 */
export function InquiryInbox({
  tab,
  q,
  selectedId = null,
  reloadKey = 0,
  className,
}: {
  tab: BuyerInquiryTab;
  q: string;
  selectedId?: string | null;
  reloadKey?: number;
  className?: string;
}) {
  const router = useRouter();
  const [res, setRes] = useState<State>({ state: "loading" });
  const [counts, setCounts] = useState<BuyerInquiryPage["counts"] | null>(null);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const seq = useRef(0);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const n = ++seq.current;
    void listInquiries({ tab, q, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      if (r.ok) setCounts(r.data.counts);
      setRes(
        r.ok
          ? { state: "ready", items: r.data.items, nextCursor: r.data.nextCursor }
          : { state: "error", failure: r },
      );
    });
  }, [tab, q, tick, reloadKey]);

  const loadMore = async () => {
    if (res.state !== "ready" || !res.nextCursor) return;
    setMore(true);
    const n = seq.current;
    const r = await listInquiries({ tab, q, cursor: res.nextCursor, limit: PAGE });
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
    router.push(inboxHref(tab, text.trim()));
  };

  const filtered = tab !== "all" || q !== "";
  const tabLabel = INQUIRY_TABS.find((t) => t.tab === tab)?.label ?? "All";
  const next = selectedId ? threadHref(selectedId, tab, q) : inboxHref(tab, q);

  return (
    <div className={cn("flex min-w-0 flex-col", className)} data-testid="inquiry-inbox">
      <nav aria-label="Inquiry status" data-testid="inquiry-tabs" className="px-4 pt-2">
        <ul className="flex gap-5 overflow-x-auto border-b border-line">
          {INQUIRY_TABS.map((t) => {
            const n = counts ? counts[t.tab] : null;
            return (
              <li key={t.tab} className="shrink-0">
                <Link
                  href={inboxHref(t.tab, q)}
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

      <form
        role="search"
        aria-label="Search your inquiries"
        onSubmit={search}
        className="flex items-end gap-2 border-b border-line px-4 py-3"
      >
        <FormField label="Search by inquiry ID, product or supplier" className="min-w-0 flex-1">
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

      {res.state === "error" && res.failure.status === 401 ? (
        <SessionExpired next={next} />
      ) : (
        <div
          data-testid={
            res.state === "error"
              ? "load-error"
              : res.state === "ready" && res.items.length === 0
                ? "inquiry-empty"
                : undefined
          }
        >
          <InboxList
            label="Inquiries"
            items={res.state === "ready" ? res.items.map(toItem) : []}
            hrefFor={(id) => threadHref(id, tab, q)}
            selectedId={selectedId}
            viewerSide="buyer"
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
                  : `No ${tabLabel.toLowerCase()} inquiries`
            }
            emptyDescription={
              !filtered
                ? "Find a product and ask the supplier directly."
                : q
                  ? "Check the inquiry ID or try another product or supplier name."
                  : "Inquiries in this status will appear here. The other tabs show the rest."
            }
            emptyAction={
              filtered ? (
                <Button asChild variant="secondary">
                  <Link href="/buyer/inquiries">Show All Inquiries</Link>
                </Button>
              ) : (
                <Button asChild variant="secondary">
                  <Link href="/search">Browse Products</Link>
                </Button>
              )
            }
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
