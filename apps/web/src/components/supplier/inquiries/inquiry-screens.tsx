"use client";
import { MessageSquare } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Breadcrumbs } from "@tenzen/ui";
import { focusAfter } from "@/lib/focus-after";
import { InquiryDetail } from "./inquiry-detail";
import { InquiryInbox } from "./inquiry-inbox";
import { inboxHref, type InboxView } from "./labels";

const frame =
  "grid min-w-0 overflow-hidden rounded-lg border border-line bg-surface-raised lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]";

interface TeamProps {
  members: readonly { id: string; name: string }[];
  meId: string;
}

/**
 * `/supplier/inquiries` (WF-044, spec 05 §7: the buyer's split layout): the inbox full width below 1200 px; from
 * 1200 px the split view with an empty reading pane until a thread is chosen (selecting one opens the thread).
 */
export function InquiryListScreen({ view, members, meId }: { view: InboxView } & TeamProps) {
  // A11Y-03: back from a thread (breadcrumb at 375 px) focus would stay on <body>; start at the inbox heading.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => focusAfter(() => heading.current, 10), []);
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="inquiry-list"
    >
      <Breadcrumbs items={[{ label: "Dashboard", href: "/supplier" }, { label: "Inquiries" }]} />
      <header className="min-w-0">
        <h1 ref={heading} tabIndex={-1} className="t-h1 text-ink outline-none">
          Inquiries
        </h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Reply within 24 hours to keep your response rate.
        </p>
      </header>
      <div className={frame}>
        <InquiryInbox
          view={view}
          members={members}
          meId={meId}
          className="border-line lg:border-r"
        />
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
 * `/supplier/inquiries/:id` (WF-045 split view): from 1200 px the inbox stays on the left with this thread marked
 * current; below 1200 px only the thread shows and the breadcrumb leads back to the list (list ↔ detail on phones).
 */
export function InquiryThreadScreen({
  inquiryId,
  view,
  members,
  meId,
  readOnly,
  canWrite,
  canViewQuotations,
  workspaceKey,
  ordersLive,
}: {
  inquiryId: string;
  view: InboxView;
  readOnly: boolean;
  canWrite: boolean;
  canViewQuotations: boolean;
  workspaceKey: string | null;
  ordersLive: boolean;
} & TeamProps) {
  const [inboxKey, setInboxKey] = useState(0);
  const refreshInbox = useCallback(() => setInboxKey((k) => k + 1), []);
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/supplier" },
          { label: "Inquiries", href: inboxHref(view) },
          { label: inquiryId },
        ]}
      />
      <div className={frame}>
        <InquiryInbox
          view={view}
          members={members}
          meId={meId}
          selectedId={inquiryId}
          reloadKey={inboxKey}
          className="hidden border-line lg:flex lg:border-r"
        />
        <div className="min-w-0 p-4 md:p-6">
          <InquiryDetail
            key={inquiryId}
            inquiryId={inquiryId}
            readOnly={readOnly}
            canWrite={canWrite}
            canViewQuotations={canViewQuotations}
            workspaceKey={workspaceKey}
            members={members}
            meId={meId}
            ordersLive={ordersLive}
            onInboxChange={refreshInbox}
          />
        </div>
      </div>
    </div>
  );
}
