"use client";
import type { ActionViewer } from "@/components/inquiry/viewer";
import { MessageSquare } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Breadcrumbs } from "@tenzen/ui";
import { focusAfter } from "@/lib/focus-after";
import Link from "@/components/link";
import type { BuyerInquiryTab } from "./api";
import { InquiryDetail } from "./inquiry-detail";
import { InquiryInbox } from "./inquiry-inbox";
import { inboxHref } from "./labels";

const frame =
  "grid min-w-0 overflow-hidden rounded-lg border border-line bg-surface-raised lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]";

/**
 * `/buyer/inquiries` (WF-019 list, spec 04 §8, nav label "Inquiries"): the inbox full width below 1200 px; from 1200 px
 * the split view with an empty reading pane until a thread is chosen (selecting one opens `/buyer/inquiries/:id`).
 */
export function InquiryListScreen({ tab, q }: { tab: BuyerInquiryTab; q: string }) {
  // A11Y-03: back from a thread (breadcrumb at 375 px) focus would stay on <body>; start at the inbox heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => focusAfter(() => heading.current, 10), []);
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="inquiry-list"
    >
      <Breadcrumbs items={[{ label: "Dashboard", href: "/buyer" }, { label: "Inquiries" }]} />
      <header className="min-w-0">
        <h1 ref={heading} tabIndex={-1} className="t-h1 text-ink outline-none">
          Inquiries
        </h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Inquiries and conversations with suppliers.{" "}
          <Link
            href="/buyer/quotations"
            className="rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          >
            All received quotations
          </Link>
        </p>
      </header>
      <div className={frame}>
        <InquiryInbox tab={tab} q={q} className="border-line lg:border-r" />
        <div className="hidden min-w-0 items-center justify-center p-6 lg:flex">
          <p className="t-body inline-flex items-center gap-2 text-ink-muted">
            <MessageSquare aria-hidden="true" size={18} />
            Select an inquiry to read the conversation.
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * `/buyer/inquiries/:id` (WF-019 split view): from 1200 px the inbox stays on the left with this thread marked
 * current; below 1200 px only the thread shows and the breadcrumb leads back to the list (list ↔ detail on phones).
 */
export function InquiryThreadScreen({
  inquiryId,
  tab,
  q,
  readOnly,
  workspaceKey,
  orderViewer = null,
  acceptShipTo = false,
}: {
  inquiryId: string;
  /** FF_ACCEPT_SHIP_TO (B-69). */
  acceptShipTo?: boolean;
  tab: BuyerInquiryTab;
  q: string;
  readOnly: boolean;
  workspaceKey: string | null;
  /** "Request order" (ORD-01); null hides it. */
  orderViewer?: ActionViewer | null;
}) {
  const [inboxKey, setInboxKey] = useState(0);
  const refreshInbox = useCallback(() => setInboxKey((k) => k + 1), []);
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/buyer" },
          { label: "Inquiries", href: inboxHref(tab, q) },
          { label: inquiryId },
        ]}
      />
      <div className={frame}>
        <InquiryInbox
          tab={tab}
          q={q}
          selectedId={inquiryId}
          reloadKey={inboxKey}
          className="hidden border-line lg:flex lg:border-r"
        />
        <div className="min-w-0 p-4 md:p-6">
          <InquiryDetail
            key={inquiryId}
            inquiryId={inquiryId}
            readOnly={readOnly}
            workspaceKey={workspaceKey}
            onInboxChange={refreshInbox}
            orderViewer={orderViewer}
            acceptShipTo={acceptShipTo}
          />
        </div>
      </div>
    </div>
  );
}
