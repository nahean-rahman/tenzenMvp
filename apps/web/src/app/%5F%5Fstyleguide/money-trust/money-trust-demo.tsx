"use client";
import { useState } from "react";
import {
  BarChart,
  CaseThread,
  CaseTimeline,
  ClearanceEligibility,
  DisputeStatusBadge,
  EvidenceGallery,
  JsonDiff,
  KbArticleCard,
  KpiTile,
  KpiTileGrid,
  LineChart,
  MaskedAmount,
  NotificationTypeFilter,
  QueueBoard,
  SettlementApprovalChip,
  SettlementStatusBadge,
  SlaIndicator,
  Switch,
  TicketPriorityBadge,
  TicketStatusBadge,
  TwoPersonApprovalBanner,
  type CaseEvent,
  type CaseMessage,
  type EvidenceItem,
  type NotificationTypeValue,
  type QueueGroup,
} from "@tenzen/ui";
import { BUYER_NOTIFICATION_TYPES } from "@/components/notifications/types";
import { DemoSection, SubHeading } from "../section";

/*
 * Demo-only fixtures (fictional, spec 11 names and IDs: STL-3310, DSP-0107, TKT-5521). Shipped screens get all of this
 * from the PAY / STL / DSP / TKT / ADASH / AUD / NTF APIs; the components never fetch. A fixed clock keeps the SLA and
 * date output stable for e2e.
 */
const NOW = Date.parse("2026-11-24T12:00:00Z");
const FIRST = { id: "u-nusrat", name: "Nusrat Jahan" };

const EVIDENCE: EvidenceItem[] = [
  {
    id: "ev1",
    fileName: "carton-count.pdf",
    contentType: "application/pdf",
    sizeBytes: 2_400_000,
    contentUrl: "#evidence-carton-count",
    uploadedBy: { name: "Emma Schneider", party: "buyer", companyName: "Hamburg Home GmbH" },
    note: "280 cartons received, 300 invoiced.",
    createdAt: "2026-11-23T09:00:00Z",
  },
  {
    id: "ev2",
    fileName: "loading-tally.pdf",
    contentType: "application/pdf",
    sizeBytes: 300_000,
    contentUrl: "#evidence-loading-tally",
    uploadedBy: { name: "Arif Chowdhury", party: "supplier", companyName: "Ananta Apparels" },
    createdAt: "2026-11-23T11:00:00Z",
  },
];

const MESSAGES: CaseMessage[] = [
  {
    id: "m1",
    body: "We counted 280 cartons, not 300.",
    party: "buyer",
    sender: { name: "Emma Schneider", companyName: "Hamburg Home GmbH" },
    isInternal: false,
    isMine: false,
    createdAt: "2026-11-23T09:00:00Z",
  },
  {
    id: "m2",
    body: "Our loading tally shows 300 cartons.",
    party: "supplier",
    sender: { name: "Arif Chowdhury", companyName: "Ananta Apparels" },
    isInternal: false,
    isMine: false,
    createdAt: "2026-11-23T10:00:00Z",
  },
  {
    id: "m3",
    body: "Weight certificate supports the supplier.",
    party: "staff",
    sender: { name: "Sadia Rahman", role: "Dispute Manager" },
    isInternal: true,
    isMine: true,
    createdAt: "2026-11-24T08:00:00Z",
  },
];

const EVENTS: CaseEvent[] = [
  {
    id: "e2",
    kind: "escalated",
    metadata: { target: "finance" },
    actor: { kind: "staff", name: "Sadia Rahman", role: "Support Agent" },
    visibility: "staff",
    note: "Payout timing question.",
    occurredAt: "2026-11-24T09:00:00Z",
  },
  {
    id: "e1",
    kind: "status_changed",
    fromStatus: null,
    toStatus: "open",
    actor: { kind: "buyer", name: "Emma Schneider" },
    occurredAt: "2026-11-23T09:00:00Z",
  },
];

const QUEUE: QueueGroup[] = [
  {
    category: "order",
    count: 2,
    tickets: [
      {
        id: "TKT-5521",
        subject: "Shipment ETA for ORD-24018",
        priority: "high",
        href: "#tkt-5521",
        requester: { name: "Emma Schneider", kind: "buyer" },
        sla: { state: "at_risk", dueAt: "2026-11-24T13:10:00Z" },
      },
      {
        id: "TKT-5524",
        subject: "Packing list correction",
        priority: "medium",
        href: "#tkt-5524",
        requester: { name: "Arif Chowdhury", kind: "supplier" },
        sla: { state: "on_track", dueAt: "2026-11-25T10:00:00Z" },
      },
    ],
  },
  {
    category: "payment",
    count: 1,
    tickets: [
      {
        id: "TKT-5530",
        subject: "Settlement STL-3310 timing",
        priority: "urgent",
        href: "#tkt-5530",
        requester: { name: "Rupsha Jute Mills", kind: "supplier" },
        sla: { state: "breached", dueAt: "2026-11-24T10:00:00Z" },
      },
    ],
  },
];

export function MoneyTrustDemo() {
  const [type, setType] = useState<NotificationTypeValue>("all");
  const [buyerType, setBuyerType] = useState<NotificationTypeValue>("all");
  const [masked, setMasked] = useState(false);
  return (
    <>
      <DemoSection
        id="finance-status"
        title="Finance status"
        intro="Amounts are masked (“Hidden”) for roles without the Finance amounts permission (BR-FIN-11), never blank or fake. Clearance eligibility and the two-person approval above $50,000 come from the server."
      >
        <SubHeading>Masked amount</SubHeading>
        <div className="flex flex-wrap items-center gap-6" data-testid="sg-masked-amount">
          <MaskedAmount amountMinor={5_420_000} currency="USD" masked={masked} />
          <MaskedAmount amountMinor={1_250_000_00} currency="BDT" masked={masked} />
          <MaskedAmount amountMinor={null} />
          <Switch label="Show as masked" checked={masked} onCheckedChange={setMasked} />
        </div>
        <SubHeading>Clearance eligibility</SubHeading>
        <div className="flex flex-wrap gap-3" data-testid="sg-clearance">
          <ClearanceEligibility eligible />
          <ClearanceEligibility eligible={false} blockedBy="not_yet" eligibleAt="2026-11-27T00:00:00Z" />
          <ClearanceEligibility eligible={false} blockedBy="dispute" />
          <ClearanceEligibility eligible={false} blockedBy="hold" />
        </div>
        <SubHeading>Settlement status and approvals</SubHeading>
        <div className="flex flex-wrap gap-3" data-testid="sg-settlement-status">
          {(["scheduled", "processing", "paid", "failed"] as const).map((s) => (
            <SettlementStatusBadge key={s} status={s} />
          ))}
          <SettlementApprovalChip status="scheduled" requiresSecondApproval firstApprovedBy={FIRST} />
        </div>
        <div className="flex flex-col gap-3" data-testid="sg-two-person">
          <TwoPersonApprovalBanner status="scheduled" requiresSecondApproval settlementId="STL-3310" />
          <TwoPersonApprovalBanner
            status="scheduled"
            requiresSecondApproval
            firstApprovedBy={FIRST}
            firstApprovedAt="2026-11-24T08:00:00Z"
            viewerId="u-nusrat"
            settlementId="STL-3310"
          />
          <TwoPersonApprovalBanner
            status="processing"
            requiresSecondApproval
            firstApprovedBy={FIRST}
            secondApprovedBy={{ id: "u-rakib", name: "Rakib Hossain" }}
            settlementId="STL-3310"
          />
        </div>
      </DemoSection>

      <DemoSection id="case-status" title="Dispute, ticket and SLA status" intro="Text label plus tone, never colour only.">
        <div className="flex flex-wrap gap-3" data-testid="sg-dispute-status">
          {(["open", "investigating", "waiting_info", "resolved", "closed"] as const).map((s) => (
            <DisputeStatusBadge key={s} status={s} />
          ))}
        </div>
        <div className="flex flex-wrap gap-3" data-testid="sg-ticket-status">
          {(["open", "assigned", "pending", "resolved", "closed"] as const).map((s) => (
            <TicketStatusBadge key={s} status={s} />
          ))}
          {(["urgent", "high", "medium", "low"] as const).map((p) => (
            <TicketPriorityBadge key={p} priority={p} />
          ))}
        </div>
        <div className="flex flex-wrap gap-3" data-testid="sg-sla">
          <SlaIndicator state="on_track" dueAt="2026-11-25T10:00:00Z" now={NOW} />
          <SlaIndicator state="at_risk" dueAt="2026-11-24T13:10:00Z" now={NOW} />
          <SlaIndicator state="breached" dueAt="2026-11-24T10:00:00Z" now={NOW} />
          <SlaIndicator state="paused" dueAt="2026-11-24T10:00:00Z" now={NOW} />
          <SlaIndicator state="met" now={NOW} />
        </div>
      </DemoSection>

      <DemoSection id="kpis-charts" title="KPI tiles and charts" intro="WF-058 admin dashboard, WF-099 finance and WF-077 support dashboards. Charts read as lists and carry a data table.">
        <KpiTileGrid label="Demo KPIs">
          <li>
            <KpiTile label="Open disputes" value={7} delta={{ direction: "up", text: "2 since last week" }} href="#kpis-charts" />
          </li>
          <li>
            <KpiTile label="Pending clearance" value={<MaskedAmount amountMinor={null} masked />} hint="Hidden for your role" />
          </li>
          <li>
            <KpiTile label="Tickets SLA at risk" value={3} delta={{ direction: "flat", text: "Same as yesterday" }} />
          </li>
          <li>
            <KpiTile label="Loading" value={0} loading />
          </li>
          <li>
            <KpiTile label="Failed tile" value={0} error="Couldn't load this figure." />
          </li>
        </KpiTileGrid>
        <div className="grid gap-4 lg:grid-cols-2" data-testid="sg-charts">
          <BarChart
            title="Orders by status"
            data={[
              { label: "Processing", value: 12 },
              { label: "In Transit", value: 8 },
              { label: "Delivered", value: 5 },
            ]}
          />
          <LineChart
            title="New buyers vs suppliers"
            xLabels={["Sep", "Oct", "Nov"]}
            series={[
              { name: "Buyers", values: [10, 14, 21] },
              { name: "Suppliers", values: [4, null, 9] },
            ]}
          />
          <BarChart title="Loading chart" data={[]} loading />
          <BarChart title="Empty chart" data={[]} emptyText="No RFQs published in this range." />
        </div>
      </DemoSection>

      <DemoSection id="json-diff" title="Audit JSON diff" intro="WF-074 audit entry: changed fields with words, old value struck, new value inserted; masked amounts show “Hidden”.">
        <div data-testid="sg-json-diff">
          <JsonDiff
            label="Changes in STL-3310"
            before={{ status: "scheduled", amount: { masked: true }, payoutReference: null, note: "Weekly run" }}
            after={{ status: "processing", amount: { masked: true }, payoutReference: "BEFTN-1182", note: "Weekly run" }}
          />
        </div>
      </DemoSection>

      <DemoSection id="notification-filter" title="Notification type filter" intro="WF-055 supplier types (05 §13) and the buyer centre types; one tab stop, arrow keys move.">
        <div className="flex flex-col gap-4" data-testid="sg-notification-filter">
          <NotificationTypeFilter value={type} onValueChange={setType} unreadCounts={{ all: 5, orders: 3, payments: 2 }} />
          <NotificationTypeFilter
            value={buyerType}
            onValueChange={setBuyerType}
            types={BUYER_NOTIFICATION_TYPES}
            label="Filter buyer notifications by type"
          />
        </div>
      </DemoSection>

      <DemoSection id="cases" title="Evidence, case thread and timeline" intro="Dispute and ticket detail building blocks. Internal notes are staff-only and never shown to the parties.">
        <EvidenceGallery items={EVIDENCE} label="Evidence for DSP-0107" groupBy="party" />
        <CaseThread messages={MESSAGES} label="Case conversation (staff view)" viewer="staff" />
        <CaseTimeline entity="ticket" events={EVENTS} label="Ticket activity" showVisibility />
      </DemoSection>

      <DemoSection id="support" title="Support queue and knowledge base" intro="WF-080 queue board by category with agent load; WF-082 knowledge-base cards.">
        <QueueBoard
          groups={QUEUE}
          agents={[
            { id: "a1", name: "Sadia Rahman", openCount: 6 },
            { id: "a2", name: "Tanvir Ahmed", openCount: 3 },
          ]}
          now={NOW}
        />
        <div className="grid gap-4 md:grid-cols-2" data-testid="sg-kb">
          <KbArticleCard
            article={{
              id: "kb1",
              title: "How payment clearance works",
              excerpt: "Payments clear 3 days after the buyer confirms delivery, unless a dispute is open.",
              category: "Payments",
              status: "published",
              updatedAt: "2026-11-20T10:00:00Z",
              href: "#kb-clearance",
            }}
            showStatus
          />
          <KbArticleCard
            article={{
              id: "kb2",
              title: "Opening a dispute",
              excerpt: "Report a problem from the order page within the dispute window.",
              category: "Disputes",
              status: "draft",
              href: "#kb-disputes",
            }}
            showStatus
          />
        </div>
      </DemoSection>
    </>
  );
}
