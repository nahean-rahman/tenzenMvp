"use client";
import { MessageSquare } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Breadcrumbs } from "@tenzen/ui";
import { focusAfter } from "@/lib/focus-after";
import { listAssignees } from "./api";
import { InquiryDetail } from "./inquiry-detail";
import { InquiryInbox } from "./inquiry-inbox";
import { inboxHref, type InboxView } from "./labels";

const frame =
  "grid min-w-0 overflow-hidden rounded-lg border border-line bg-surface-raised lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]";

interface TeamProps {
  meId: string;
}

type Member = { id: string; name: string };

/**
 * WF-044 assignee filter and WF-045 picker (BR-INQ-10): the assignable members from SINQ-13 (T4-F3), read once per
 * screen. Empty while loading or when the read fails: the filter and picker then offer "me" / "Unassigned" and the
 * current assignee only, and SINQ-06 still validates every assignment on the server.
 */
function useAssignees(): readonly Member[] {
  const [members, setMembers] = useState<readonly Member[]>([]);
  useEffect(() => {
    let live = true;
    void listAssignees().then((r) => {
      if (live && r.ok) setMembers(r.data.items.map(({ id, name }) => ({ id, name })));
    });
    return () => {
      live = false;
    };
  }, []);
  return members;
}

/**
 * `/supplier/inquiries` (WF-044, spec 05 §7: the buyer's split layout): the inbox full width below 1200 px; from
 * 1200 px the split view with an empty reading pane until a thread is chosen (selecting one opens the thread).
 */
export function InquiryListScreen({ view, meId }: { view: InboxView } & TeamProps) {
  const members = useAssignees();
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
  meId,
  readOnly,
  canWrite,
  canViewQuotations,
  workspaceKey,
  savedReplies = false,
}: {
  inquiryId: string;
  view: InboxView;
  /** FF_SAVED_REPLIES (B-73). */
  savedReplies?: boolean;
  readOnly: boolean;
  canWrite: boolean;
  canViewQuotations: boolean;
  workspaceKey: string | null;
} & TeamProps) {
  const members = useAssignees();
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
            onInboxChange={refreshInbox}
            savedReplies={savedReplies}
          />
        </div>
      </div>
    </div>
  );
}
