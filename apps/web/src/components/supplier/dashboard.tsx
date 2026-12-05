"use client";
import {
  ClipboardList,
  FileText,
  MessageSquare,
  Package,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  DateText,
  EmptyState,
  InlineAlert,
  Money,
  StatusBadge,
} from "@tenzen/ui";
import { getDashboard, type SupplierDashboard as Data } from "./api";
import { activityLabel, docLabel, levelLabel } from "./copy";
import { LoadFailure, PageSkeleton, useResource } from "./states";

const LINK =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

function StatCard({
  label,
  value,
  icon,
  detail,
  testId,
}: {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  detail?: ReactNode;
  testId: string;
}) {
  return (
    <Card className="flex min-w-0 items-start gap-3" data-testid={testId}>
      <span
        aria-hidden="true"
        className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className="t-small text-ink-muted">{label}</p>
        <p className="t-h2 text-ink tabular-nums">{value}</p>
        {detail ? <p className="t-small text-ink-muted">{detail}</p> : null}
      </div>
    </Card>
  );
}

function DashboardHeader({
  firstName,
  companyName,
  action,
}: {
  firstName: string;
  companyName: string;
  action?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="t-h1 text-ink">Welcome back, {firstName}</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Here is what needs your attention at {companyName} today.
        </p>
      </div>
      {action}
    </header>
  );
}

/** WF-035 Supplier Portal Dashboard (SUP-05). Revenue chart and announcements are not built (B-38, flags off). */
export function SupplierDashboard({
  firstName,
  companyName,
  canAddProduct,
}: {
  firstName: string;
  companyName: string;
  canAddProduct: boolean;
}) {
  const { res, reload } = useResource(getDashboard);
  // The heading needs no dashboard data, so it renders in the first HTML (it is the page's LCP element on phones);
  // only the figures below wait for SUP-05.
  if (res.state === "loading") {
    return (
      <div className="flex flex-col gap-6">
        <DashboardHeader firstName={firstName} companyName={companyName} />
        <PageSkeleton label="Loading your dashboard" cards={3} heading={false} />
      </div>
    );
  }
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="your dashboard"
        next="/supplier"
      />
    );
  }
  const d: Data = res.data;
  const k = d.kpis;
  const registrationOpen = d.todos.some((t) => t.type === "onboarding");
  const clearance = k.pendingClearance;
  // Tasks come from the server (SUP-05 todos), including missing and expiring required documents (UX-9, NF-6).
  const todos = d.todos;

  return (
    <div className="flex flex-col gap-6" data-testid="supplier-dashboard">
      <DashboardHeader
        firstName={firstName}
        companyName={companyName}
        action={
          canAddProduct && !registrationOpen ? (
            <Button asChild variant="primary" size="lg">
              <Link href="/supplier/products/new" data-testid="dashboard-add-product">
                <Plus aria-hidden="true" size={18} />
                Add Product
              </Link>
            </Button>
          ) : null
        }
      />

      {registrationOpen ? (
        <InlineAlert
          tone="warning"
          title="Finish your registration"
          action={
            <Button asChild variant="primary" size="sm">
              <Link href="/onboarding/supplier" data-testid="dashboard-finish-registration">
                Continue Registration
              </Link>
            </Button>
          }
        >
          Your progress is saved. Complete the remaining steps to submit your company for
          verification.
        </InlineAlert>
      ) : null}

      <section
        aria-label="Key figures"
        className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3"
      >
        <StatCard
          testId="kpi-products"
          label="Products live"
          value={k.productsApproved}
          detail={`${k.productsTotal} in total · ${k.pendingApprovals} awaiting approval`}
          icon={<Package size={20} />}
        />
        <StatCard
          testId="kpi-inquiries"
          label="New inquiries"
          value={k.newInquiries}
          icon={<MessageSquare size={20} />}
        />
        <StatCard
          testId="kpi-rfqs"
          label="Open RFQs matching you"
          value={k.openMatchingRfqs}
          detail={`${k.submittedQuotations} ${k.submittedQuotations === 1 ? "quotation" : "quotations"} awaiting the buyer`}
          icon={<FileText size={20} />}
        />
        <StatCard
          testId="kpi-orders"
          label="Active orders"
          value={k.activeOrders}
          detail={`${k.shipmentsNeedingUpdate} ${k.shipmentsNeedingUpdate === 1 ? "shipment" : "shipments"} to update`}
          icon={<ShoppingCart size={20} />}
        />
        <StatCard
          testId="kpi-clearance"
          label="Pending clearance"
          value={
            "masked" in clearance ? (
              <span className="t-body text-ink-muted">Not available for your role</span>
            ) : (
              <Money amountMinor={clearance.amountMinor} currency={clearance.currency} />
            )
          }
          icon={<Wallet size={20} />}
        />
      </section>

      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-2">
        <Card as="section" aria-labelledby="dash-verification" data-testid="dashboard-verification">
          <h2 id="dash-verification" className="t-h3 mb-3 text-ink">
            Verification Status
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              tone={d.verification.level === "unverified" ? "neutral" : "teal"}
              icon={<ShieldCheck size={12} />}
            >
              {levelLabel(d.verification.level)}
            </Badge>
            <StatusBadge domain="verification" status={d.verification.caseStatus} />
          </div>
          <div className="mt-4">
            <div className="t-small mb-1 flex justify-between text-ink-muted">
              <span id="dash-ver-progress">Documents provided</span>
              <span>{d.verification.progressPercent}%</span>
            </div>
            <div
              role="progressbar"
              aria-labelledby="dash-ver-progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={d.verification.progressPercent}
              className="h-2 overflow-hidden rounded-pill bg-neutral-100"
            >
              <div
                className="h-full rounded-pill bg-success-strong"
                style={{ width: `${d.verification.progressPercent}%` }}
              />
            </div>
          </div>
          {d.verification.missingItems.length ? (
            <p className="t-body mt-3 text-ink-muted">
              Still needed: {d.verification.missingItems.map(docLabel).join(", ")}.
            </p>
          ) : null}
          <div className="mt-4">
            <Button asChild variant="secondary">
              <Link href="/supplier/verification" data-testid="dashboard-open-verification">
                Open Verification Center
              </Link>
            </Button>
          </div>
        </Card>

        <Card as="section" aria-labelledby="dash-tasks" data-testid="dashboard-tasks">
          <h2 id="dash-tasks" className="t-h3 mb-3 text-ink">
            Pending Tasks
          </h2>
          {todos.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {todos.map((t) => (
                <li key={`${t.type}-${t.link}`} className="flex items-center gap-3 py-3">
                  <ClipboardList aria-hidden="true" size={18} className="shrink-0 text-ink-muted" />
                  <Link
                    href={t.link}
                    className={`t-body-strong min-h-11 flex-1 content-center md:min-h-0 ${LINK}`}
                  >
                    {t.label}
                  </Link>
                  {t.dueAt ? <DateText value={t.dueAt} className="t-small text-ink-muted" /> : null}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              headingLevel={3}
              title="You're all caught up"
              description="New tasks appear here when buyers contact you or a document needs attention."
            />
          )}
        </Card>
      </div>

      <Card as="section" aria-labelledby="dash-activity" data-testid="dashboard-activity">
        <h2 id="dash-activity" className="t-h3 mb-3 text-ink">
          Recent Activity
        </h2>
        {d.recentActivity.length ? (
          <ol className="flex flex-col divide-y divide-line">
            {d.recentActivity.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
              >
                <span className="t-body min-w-0 text-ink">
                  <span className="t-body-strong">{a.actor.name}</span> · {activityLabel(a.action)}
                </span>
                <DateText value={a.at} className="t-small text-ink-muted" />
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            headingLevel={3}
            title="No activity yet"
            description="Changes to your company, products and verification will appear here."
          />
        )}
      </Card>
    </div>
  );
}
