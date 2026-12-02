"use client";
import {
  Button,
  InboxList,
  InquiryStatusBadge,
  MessageComposer,
  MessageThread,
  QuotationStatusBadge,
  RadioGroup,
  ReasonDialog,
  RfqOpportunityCard,
  RfqOpportunityCardSkeleton,
  RfqStatusBadge,
  STATUS_MAP,
  Switch,
  type InboxItem,
  type LinkComponent,
  type MessageSendPayload,
  type ReasonAction,
  type ReasonDialogResult,
  type ReasonEntity,
  type RfqOpportunity,
  type ThreadMessage,
  type UploadContext,
} from "@tenzen/ui";
import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { DemoSection, SubHeading } from "../section";

/*
 * Demo-only fixtures (fictional, spec 11 companies). Shipped screens get all of this from the INQ / SINQ / SRFQ /
 * BQT / SQT / ATRD APIs; the components never fetch. A fixed clock keeps times and countdowns stable for e2e.
 */
const NOW = Date.parse("2026-11-30T12:00:00Z");

function StateSwitch<T extends string>({
  name,
  value,
  onChange,
  states,
}: {
  name: string;
  value: T;
  onChange: (s: T) => void;
  states: readonly { value: T; label: string }[];
}) {
  return (
    <RadioGroup
      aria-label={`${name} demo state`}
      orientation="horizontal"
      value={value}
      onValueChange={(v) => onChange(v as T)}
      options={states.map((s) => ({ value: s.value, label: s.label }))}
    />
  );
}

function ActionLog({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p role="status" data-testid={`${id}-log`} className="t-small min-h-5 text-ink-muted">
      {children}
    </p>
  );
}

/** Demo upload: progresses quickly and resolves an upload id (the screen calls UPL-01/02). */
async function demoUpload(file: File, ctx: UploadContext) {
  for (const p of [30, 70, 100]) {
    if (ctx.signal.aborted) throw new Error("Cancelled");
    await new Promise((r) => setTimeout(r, 60));
    ctx.onProgress(p);
  }
  return { id: `upl-${file.name}` };
}

/* ------------------------------------------------------------------ Thread */
const att = (name: string, type: string, size: number) => ({
  uploadId: `u-${name}`,
  fileName: name,
  contentType: type,
  sizeBytes: size,
  contentUrl: `#${name}`,
});

const SUPPLIER_VIEW: ThreadMessage[] = [
  {
    id: "m1",
    body: "Hello, we need 5,000 bags with a 1-colour logo. Can you share the price at that quantity and a sample lead time?",
    side: "buyer",
    sender: { name: "Hamburg Home GmbH" },
    isInternal: false,
    isMine: false,
    attachments: [att("logo-artwork.pdf", "application/pdf", 655_360)],
    createdAt: "2026-11-28T09:12:00Z",
  },
  {
    id: "m2",
    body: "Inquiry received.",
    side: "system",
    isInternal: false,
    isMine: false,
    attachments: [],
    createdAt: "2026-11-28T09:12:30Z",
  },
  {
    id: "m3",
    body: "Thank you. $1.45 per piece FOB Chattogram for 5,000 with 1-colour print. Sample ships Thursday via DHL.",
    side: "supplier",
    sender: { name: "Farhana Akter" },
    isInternal: false,
    isMine: true,
    attachments: [att("rupsha-print-guide.pdf", "application/pdf", 655_360)],
    readAt: "2026-11-28T16:40:00Z",
    createdAt: "2026-11-28T15:02:00Z",
  },
  {
    id: "m4",
    body: "Check jute stock before we confirm the sample date. Natural jute is low this week.",
    side: "supplier",
    sender: { name: "Farhana Akter" },
    isInternal: true,
    isMine: true,
    attachments: [],
    readAt: null,
    createdAt: "2026-11-29T08:30:00Z",
  },
  {
    id: "m5",
    body: "Great. Could you also quote 10,000 pieces with a 2-colour print?",
    side: "buyer",
    sender: { name: "Hamburg Home GmbH" },
    isInternal: false,
    isMine: false,
    attachments: [],
    createdAt: "2026-11-30T09:05:00Z",
  },
];

const BUYER_VIEW: ThreadMessage[] = SUPPLIER_VIEW.filter((m) => !m.isInternal).map((m) =>
  m.side === "system"
    ? m
    : m.side === "buyer"
      ? { ...m, isMine: true, sender: { name: "Emma Schneider" }, readAt: "2026-11-28T10:00:00Z" }
      : { ...m, isMine: false, sender: { name: "Rupsha Jute Mills" }, readAt: null },
);

type ThreadState = "supplier" | "buyer" | "loading" | "empty" | "error" | "closed";

function ThreadDemo() {
  const [state, setState] = useState<ThreadState>("supplier");
  const [extra, setExtra] = useState<ThreadMessage[]>([]);
  const [failNext, setFailNext] = useState(false);
  const [log, setLog] = useState("");
  const buyer = state === "buyer";
  const base = state === "empty" ? [] : buyer ? BUYER_VIEW : SUPPLIER_VIEW;
  const messages = [...base, ...extra];

  const send = async (p: MessageSendPayload) => {
    await new Promise((r) => setTimeout(r, 150));
    if (failNext) {
      setFailNext(false);
      throw new Error("Your message wasn't sent because the connection dropped. Try again.");
    }
    setExtra((x) => [
      ...x,
      {
        id: `new-${x.length}`,
        body: p.body,
        side: buyer ? "buyer" : "supplier",
        sender: { name: buyer ? "Emma Schneider" : "Farhana Akter" },
        isInternal: p.internal,
        isMine: true,
        attachments: p.attachmentUploadIds.map((id) =>
          att(id.replace(/^upl-/, ""), "application/pdf", 20_480),
        ),
        readAt: null,
        createdAt: new Date(NOW + 60_000 * (x.length + 1)).toISOString(),
      },
    ]);
    setLog(
      `${p.internal ? "Internal note" : "Reply"} sent: ${p.attachmentUploadIds.length} attachment(s), internal=${p.internal}`,
    );
  };

  return (
    <DemoSection
      id="ds-thread"
      title="Message Thread & Composer"
      intro="WF-017, WF-019, WF-045. Day separators, the caller's messages on the right with Sent / Read in text, internal notes as dashed yellow cards labelled “Internal note — only your team can see this” (BR-INQ-09, never returned to buyers), attachments as download links, a “New messages” divider, and a polite announcement for messages that arrive. The composer attaches files through the shared upload zone (max 5) and, for supplier teams, switches between Reply and Internal note."
    >
      <StateSwitch
        name="Thread"
        value={state}
        onChange={(s) => {
          setState(s);
          setExtra([]);
          setLog("");
        }}
        states={[
          { value: "supplier", label: "Supplier view" },
          { value: "buyer", label: "Buyer view" },
          { value: "loading", label: "Loading" },
          { value: "empty", label: "Empty" },
          { value: "error", label: "Error" },
          { value: "closed", label: "Closed" },
        ]}
      />
      <Switch label="Fail the next send" checked={failNext} onCheckedChange={setFailNext} />
      <div className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-3 md:p-4">
        <MessageThread
          key={state}
          label={
            buyer ? "Conversation with Rupsha Jute Mills" : "Conversation with Hamburg Home GmbH"
          }
          messages={messages}
          unreadCount={state === "supplier" ? 1 : 0}
          counterpartyName={buyer ? "Rupsha Jute Mills" : "Hamburg Home GmbH"}
          hasOlder={state === "supplier"}
          onLoadOlder={() => setLog("Load earlier messages")}
          loading={state === "loading"}
          error={
            state === "error"
              ? "The messages for INQ-31220 didn't load. Your messages are safe."
              : null
          }
          errorRef="ERR-7F21"
          onRetry={() => setState("supplier")}
          maxHeight="28rem"
        />
        {state === "loading" || state === "error" ? null : (
          <MessageComposer
            key={`c-${state}`}
            recipientName={buyer ? "Rupsha Jute Mills" : "Hamburg Home GmbH"}
            allowInternal={!buyer}
            onUpload={demoUpload}
            onSend={send}
            {...(state === "closed"
              ? {
                  disabledReason:
                    "This inquiry is closed. Start a new inquiry to continue the conversation.",
                }
              : {})}
          />
        )}
      </div>
      <ActionLog id="thread">{log}</ActionLog>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------- Inbox */
const SUPPLIER_INBOX: InboxItem[] = [
  {
    id: "INQ-31220",
    status: "awaiting_supplier",
    counterparty: { name: "Hamburg Home GmbH" },
    product: { name: "Natural Jute Shopping Bag" },
    lastMessage: {
      preview: "Hello, we need 5,000 bags with a 1-colour logo…",
      at: "2026-11-30T03:12:00Z",
      side: "buyer",
    },
    unreadCount: 2,
    quoteRequested: true,
    timing: {
      receivedAt: "2026-11-30T03:12:00Z",
      firstRepliedAt: null,
      replyDueAt: "2026-12-01T03:12:00Z",
    },
    assignedTo: { name: "Farhana Akter" },
    updatedAt: "2026-11-30T03:12:00Z",
  },
  {
    id: "INQ-31214",
    status: "sent",
    counterparty: { name: "Holland Basics B.V." },
    product: { name: "Jute Gift Pouch 15×20" },
    lastMessage: {
      preview: "Can you send a sample to Rotterdam?",
      at: "2026-11-29T14:30:00Z",
      side: "buyer",
    },
    unreadCount: 1,
    timing: {
      receivedAt: "2026-11-29T14:30:00Z",
      firstRepliedAt: null,
      replyDueAt: "2026-11-30T14:30:00Z",
    },
    updatedAt: "2026-11-29T14:30:00Z",
  },
  {
    id: "INQ-31209",
    status: "awaiting_supplier",
    counterparty: { name: "Northfield Outfitters" },
    product: null,
    lastMessage: { preview: "Price for 20,000 pieces?", at: "2026-11-28T08:00:00Z", side: "buyer" },
    unreadCount: 1,
    timing: {
      receivedAt: "2026-11-28T08:00:00Z",
      firstRepliedAt: null,
      replyDueAt: "2026-11-29T08:00:00Z",
    },
    updatedAt: "2026-11-28T08:00:00Z",
  },
  {
    id: "INQ-31207",
    status: "replied",
    counterparty: { name: "Casa Marino S.r.l." },
    product: { name: "Natural Jute Shopping Bag" },
    lastMessage: { preview: "Print guide attached.", at: "2026-11-22T16:40:00Z", side: "supplier" },
    unreadCount: 0,
    timing: {
      receivedAt: "2026-11-22T10:02:00Z",
      firstRepliedAt: "2026-11-22T16:40:00Z",
      replyDueAt: null,
    },
    updatedAt: "2026-11-22T16:40:00Z",
  },
  {
    id: "INQ-31155",
    status: "converted_rfq",
    counterparty: { name: "Dhaka Living Ltd." },
    product: { name: "Corrugated Carton 5-Ply" },
    lastMessage: {
      preview: "We'll post this as an RFQ.",
      at: "2026-11-09T11:00:00Z",
      side: "buyer",
    },
    unreadCount: 0,
    timing: {
      receivedAt: "2026-11-08T10:00:00Z",
      firstRepliedAt: "2026-11-08T12:00:00Z",
      replyDueAt: null,
    },
    updatedAt: "2026-11-09T11:00:00Z",
  },
];

const BUYER_INBOX: InboxItem[] = [
  {
    id: "INQ-31207",
    status: "replied",
    counterparty: { name: "Rupsha Jute Mills", verificationLevel: "verified_exporter" },
    product: { name: "Natural Jute Shopping Bag" },
    lastMessage: {
      preview: "Sample ships Thursday via DHL.",
      at: "2026-11-30T10:02:00Z",
      side: "supplier",
    },
    unreadCount: 1,
    updatedAt: "2026-11-30T10:02:00Z",
  },
  {
    id: "INQ-31199",
    status: "quoted",
    counterparty: { name: "Padma Home Textiles", verificationLevel: "verified" },
    product: { name: "Cotton Kitchen Towel Set" },
    lastMessage: {
      preview: "Quotation QT-55120 attached.",
      at: "2026-11-26T09:00:00Z",
      side: "supplier",
    },
    unreadCount: 0,
    updatedAt: "2026-11-26T09:00:00Z",
  },
  {
    id: "INQ-31188",
    status: "awaiting_supplier",
    counterparty: { name: "Sundarban Leather Works", verificationLevel: null },
    product: null,
    lastMessage: {
      preview: "Do you make wallets in brown?",
      at: "2026-11-25T09:00:00Z",
      side: "buyer",
    },
    unreadCount: 0,
    updatedAt: "2026-11-25T09:00:00Z",
  },
  {
    id: "INQ-31120",
    status: "converted_order",
    counterparty: { name: "Karnaphuli Ceramics", verificationLevel: "audited" },
    product: { name: "Stoneware Mug 350 ml" },
    lastMessage: {
      preview: "Order ORD-24011 · Pending Supplier Acceptance",
      at: "2026-11-11T09:00:00Z",
      side: "buyer",
    },
    unreadCount: 0,
    updatedAt: "2026-11-11T09:00:00Z",
  },
];

type InboxState = "supplier" | "buyer" | "loading" | "empty" | "error";

function InboxDemo() {
  const [state, setState] = useState<InboxState>("supplier");
  const [selected, setSelected] = useState<string | null>("INQ-31220");
  // Demo link: selects the row instead of navigating (screens pass next/link). Stable so rows keep focus.
  const SelectLink = useMemo<LinkComponent>(() => {
    function DemoSelectLink({ href, onClick, ...rest }: ComponentProps<LinkComponent>) {
      return (
        <a
          href={href}
          {...rest}
          onClick={(e) => {
            onClick?.(e);
            e.preventDefault();
            setSelected(href.slice(1));
          }}
        />
      );
    }
    return DemoSelectLink as LinkComponent;
  }, []);
  const supplier = state !== "buyer";
  const items = state === "empty" ? [] : supplier ? SUPPLIER_INBOX : BUYER_INBOX;
  const current = items.find((i) => i.id === selected);
  return (
    <DemoSection
      id="ds-inbox"
      title="Inbox List (Split Pane)"
      intro="WF-019, WF-044. Each row is one link: other party, verification badge (buyer view), INQ id, product, last message, time, status badge, “n unread” in text with a bold title, and for suppliers the 24 h reply chip (BR-INQ-11: neutral, caution under 4 h, error when overdue). The selected row has aria-current. Below 768 px the screen shows the list or the thread, not both."
    >
      <StateSwitch
        name="Inbox"
        value={state}
        onChange={(s) => {
          setState(s);
          setSelected(s === "buyer" ? "INQ-31207" : "INQ-31220");
        }}
        states={[
          { value: "supplier", label: "Supplier" },
          { value: "buyer", label: "Buyer" },
          { value: "loading", label: "Loading" },
          { value: "empty", label: "Empty" },
          { value: "error", label: "Error" },
        ]}
      />
      <div className="grid min-w-0 overflow-hidden rounded-lg border border-line bg-surface-raised lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <InboxList
          label="Inquiries"
          items={items}
          hrefFor={(id) => `#${id}`}
          selectedId={selected}
          viewerSide={supplier ? "supplier" : "buyer"}
          showReplyDue={supplier}
          now={NOW}
          loading={state === "loading"}
          error={state === "error" ? "Inquiries didn't load. Nothing was lost." : null}
          onRetry={() => setState("supplier")}
          emptyTitle="No inquiries yet"
          emptyDescription="Inquiries from buyers appear here. Complete your company profile so buyers can find you."
          emptyAction={<Button variant="primary">Complete Profile</Button>}
          hasMore={items.length > 3}
          onLoadMore={() => undefined}
          linkComponent={SelectLink}
          className="border-line lg:border-r"
        />
        <div className="hidden min-w-0 p-6 lg:block">
          <p className="t-body text-ink-muted" data-testid="inbox-selected">
            {current
              ? `Selected ${current.id} · ${current.counterparty.name}`
              : "Select an inquiry"}
          </p>
        </div>
      </div>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- RFQ cards */
const RFQ_BASE: RfqOpportunity = {
  id: "RFQ-8841",
  status: "published",
  title: "Jute Floor Rug 120×180",
  category: { name: "Home Textiles" },
  quantity: 1500,
  unit: "Pieces",
  destinationCountry: "IT",
  destinationPort: "Genoa",
  targetUnitPrice: { amountMinor: 950, currency: "USD" },
  deadline: "2026-12-12T23:59:59Z",
  postedAt: "2026-11-24T09:14:00Z",
  quoteCount: 3,
  buyer: { country: "IT", businessType: "retailer", memberSince: 2019, emailVerified: null },
  visibility: "all_verified",
  invited: false,
  matching: true,
  saved: false,
  dismissed: false,
  certificationsRequired: ["OEKO-TEX"],
  responseStatus: "not_responded",
  myQuotation: null,
  quotable: true,
  quoteLock: null,
};

const RFQS: RfqOpportunity[] = [
  RFQ_BASE,
  {
    ...RFQ_BASE,
    id: "RFQ-8853",
    title: "Jute Gift Pouch 15×20",
    category: { name: "Packaging" },
    quantity: 30000,
    destinationCountry: "US",
    destinationPort: null,
    targetUnitPrice: null,
    deadline: "2026-12-01T06:00:00Z",
    quoteCount: 0,
    buyer: { country: "US", businessType: "importer", memberSince: null, emailVerified: null },
    certificationsRequired: [],
    quotable: false,
    quoteLock: { reason: "supplier_not_verified" },
  },
  {
    ...RFQ_BASE,
    id: "RFQ-8846",
    title: "Corrugated Carton 5-Ply",
    category: { name: "Packaging" },
    quantity: 50000,
    destinationCountry: "BD",
    destinationPort: "Dhaka",
    targetUnitPrice: { amountMinor: 38, currency: "USD" },
    deadline: "2026-12-02T23:59:59Z",
    quoteCount: 6,
    visibility: "exporters_only",
    invited: true,
    buyer: { country: "BD", businessType: "distributor", memberSince: 2021, emailVerified: true },
    quotable: false,
    quoteLock: { reason: "verified_exporter_required" },
  },
  {
    ...RFQ_BASE,
    id: "RFQ-8821",
    title: "Organic Cotton Tote Bag",
    quantity: 20000,
    destinationCountry: "DE",
    destinationPort: "Hamburg",
    targetUnitPrice: { amountMinor: 110, currency: "USD" },
    deadline: "2026-12-05T23:59:59Z",
    quoteCount: 4,
    status: "quotes_received",
    buyer: { country: "DE", businessType: "brand", memberSince: 2018, emailVerified: null },
    responseStatus: "quoted",
    myQuotation: { id: "QT-55102", status: "revised", version: 2, shortlisted: false },
  },
];

type RfqState = "cards" | "loading" | "empty";

function RfqCardDemo() {
  const [state, setState] = useState<RfqState>("cards");
  const [saved, setSaved] = useState<Record<string, boolean>>({ "RFQ-8821": true });
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const [log, setLog] = useState("");
  return (
    <DemoSection
      id="ds-rfq-card"
      title="RFQ Opportunity Card"
      intro="WF-046, spec 05 §8. Requirement, quantity, target price, destination, deadline countdown and “n quotes so far”; the buyer appears as a summary only — country, business type, member since, email verified — never a name or contact (BR-RFQ-13). When the company can't quote, Quote Now is locked and the reason is written out (BR-VER-13). Save is a toggle; Not interested hides the card with Undo."
    >
      <StateSwitch
        name="RFQ cards"
        value={state}
        onChange={setState}
        states={[
          { value: "cards", label: "Cards" },
          { value: "loading", label: "Loading" },
          { value: "empty", label: "Empty" },
        ]}
      />
      {state === "loading" ? (
        <div role="status" aria-busy="true" className="grid gap-4 xl:grid-cols-2">
          <span className="sr-only">Loading RFQs</span>
          <RfqOpportunityCardSkeleton />
          <RfqOpportunityCardSkeleton />
        </div>
      ) : state === "empty" ? (
        <p className="t-body text-ink-muted">
          The screen shows its own empty state (no matching RFQs) here; the card has no empty
          variant.
        </p>
      ) : (
        <ul aria-label="RFQ opportunities" className="grid min-w-0 gap-4 xl:grid-cols-2">
          {RFQS.map((r) => (
            <li key={r.id} className="min-w-0">
              <RfqOpportunityCard
                rfq={{ ...r, saved: saved[r.id] ?? false, dismissed: dismissed[r.id] ?? false }}
                href={`#${r.id}`}
                quoteHref={`#quote-${r.id}`}
                quotationHref={(id) => `#${id}`}
                verificationHref="#verification"
                now={NOW}
                onToggleSave={(next) => {
                  setSaved((s) => ({ ...s, [r.id]: next }));
                  setLog(`${next ? "Saved" : "Unsaved"} ${r.id}`);
                }}
                onDismiss={() => {
                  setDismissed((d) => ({ ...d, [r.id]: true }));
                  setLog(`Not interested: ${r.id}`);
                }}
                onRestore={() => {
                  setDismissed((d) => ({ ...d, [r.id]: false }));
                  setLog(`Restored ${r.id}`);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <ActionLog id="rfq-card">{log}</ActionLog>
    </DemoSection>
  );
}

/* ----------------------------------------------------------- Reason dialog */
interface DialogCase {
  key: string;
  label: string;
  entity: ReasonEntity;
  action: ReasonAction;
  recordId: string;
  objectName?: string;
  codes?: boolean;
}

const CASES: DialogCase[] = [
  {
    key: "accept",
    label: "Accept quotation",
    entity: "quotation",
    action: "accept",
    recordId: "QT-55102",
  },
  {
    key: "reject",
    label: "Reject quotation",
    entity: "quotation",
    action: "reject",
    recordId: "QT-55108",
  },
  {
    key: "reject-codes",
    label: "Reject quotation (reason codes flag on)",
    entity: "quotation",
    action: "reject",
    recordId: "QT-55111",
    codes: true,
  },
  {
    key: "withdraw",
    label: "Withdraw quotation",
    entity: "quotation",
    action: "withdraw",
    recordId: "QT-55115",
  },
  {
    key: "close-rfq",
    label: "Close RFQ",
    entity: "rfq",
    action: "close",
    recordId: "RFQ-8821",
    objectName: "Organic Cotton Tote Bag",
  },
  { key: "cancel-rfq", label: "Cancel RFQ", entity: "rfq", action: "cancel", recordId: "RFQ-8841" },
  {
    key: "remove-rfq",
    label: "Remove RFQ (admin)",
    entity: "rfq",
    action: "remove",
    recordId: "RFQ-8853",
  },
  {
    key: "close-inquiry",
    label: "Close inquiry",
    entity: "inquiry",
    action: "close",
    recordId: "INQ-31220",
  },
];

const REJECT_CODES = [
  { value: "price_too_high", label: "Price too high" },
  { value: "lead_time_too_long", label: "Lead time too long" },
  { value: "terms_not_acceptable", label: "Terms not acceptable" },
  { value: "chose_another_supplier", label: "Chose another supplier" },
  { value: "other", label: "Other" },
];

function ReasonDialogDemo() {
  const [open, setOpen] = useState<string | null>(null);
  const [failNext, setFailNext] = useState(false);
  const [log, setLog] = useState("");
  const c = CASES.find((x) => x.key === open);
  const confirm = async (result: ReasonDialogResult) => {
    await new Promise((r) => setTimeout(r, 200));
    if (failNext) {
      setFailNext(false);
      throw new Error("Someone changed this record a moment ago. Reload it and try again.");
    }
    setLog(`${c?.label}: ${JSON.stringify(result)}`);
  };
  return (
    <DemoSection
      id="ds-reason"
      title="Reason Dialog"
      intro="BR-GEN-14 confirm dialogs for accept, reject, withdraw, close, cancel and remove. Each names the record and the consequence. Reasons follow the contract: reject (3–500) and withdraw / remove (3–1000) need one, cancel takes an optional one, accept and close take none. With FF_QUOTATION_REASON_CODES on, reject asks for a code and an optional note. Errors show on blur and clear when fixed; a failed action keeps the dialog open with the message."
    >
      <Switch label="Fail the next action" checked={failNext} onCheckedChange={setFailNext} />
      <div className="flex flex-wrap gap-2">
        {CASES.map((x) => (
          <Button key={x.key} variant="outline" onClick={() => setOpen(x.key)}>
            {x.label}
          </Button>
        ))}
      </div>
      {c ? (
        <ReasonDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
          entity={c.entity}
          action={c.action}
          recordId={c.recordId}
          {...(c.objectName ? { objectName: c.objectName } : {})}
          {...(c.codes ? { reasonCodes: REJECT_CODES, withNote: true } : {})}
          onConfirm={confirm}
        >
          {c.action === "accept" ? (
            <dl className="t-body grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-ink-muted">Supplier</dt>
              <dd className="text-ink">Ananta Apparels</dd>
              <dt className="text-ink-muted">Total</dt>
              <dd className="text-ink">$21,600.00</dd>
            </dl>
          ) : null}
        </ReasonDialog>
      ) : null}
      <ActionLog id="reason">{log}</ActionLog>
    </DemoSection>
  );
}

/* ---------------------------------------------------------- Status badges */
function TradeStatusDemo() {
  return (
    <DemoSection
      id="ds-trade-status"
      title="Trade Status Badges"
      intro="Exact labels for every inquiry, RFQ and quotation status in the contract enums (spec 08), including Converted to RFQ / Converted to Order, Revised and Not Selected. Status is always text plus tone, never colour alone."
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-3">
          <SubHeading>Inquiry</SubHeading>
          <ul aria-label="Inquiry statuses" className="flex flex-wrap gap-2">
            {Object.keys(STATUS_MAP.inquiry).map((k) => (
              <li key={k}>
                <InquiryStatusBadge status={k} />
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-3">
          <SubHeading>RFQ</SubHeading>
          <ul aria-label="RFQ statuses" className="flex flex-wrap gap-2">
            {Object.keys(STATUS_MAP.rfq).map((k) => (
              <li key={k}>
                <RfqStatusBadge status={k} />
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-3">
          <SubHeading>Quotation</SubHeading>
          <ul aria-label="Quotation statuses" className="flex flex-wrap gap-2">
            {Object.keys(STATUS_MAP.quotation).map((k) => (
              <li key={k}>
                <QuotationStatusBadge status={k} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </DemoSection>
  );
}

export function MessagingDemo() {
  return (
    <>
      <ThreadDemo />
      <InboxDemo />
      <RfqCardDemo />
      <ReasonDialogDemo />
      <TradeStatusDemo />
    </>
  );
}
