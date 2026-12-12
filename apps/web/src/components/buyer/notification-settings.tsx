"use client";
import { useState, type FormEvent } from "react";
import {
  Card,
  CardHeader,
  Checkbox,
  EmptyState,
  InlineAlert,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import {
  describeFailure,
  getNotificationPreferences,
  updateNotificationPreferences,
  type ApiFailure,
  type NotificationAudience,
  type NotificationPreferenceRow,
} from "./api";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "./states";
import { UnsavedBar } from "./unsaved-bar";

const NEXT = "/buyer/settings/notifications";

/** Plain-language names for the BR-NOT-17 matrix rows (components/schemas/NotificationEventKey). */
export const EVENT_LABELS: Record<
  NotificationPreferenceRow["event"],
  { label: string; hint: string }
> = {
  "inquiry.received": { label: "New inquiries", hint: "A buyer sends your company an inquiry." },
  "inquiry.replied": { label: "Inquiry replies", hint: "A supplier replies to your inquiry." },
  "rfq.matching": { label: "Matching RFQs", hint: "A new RFQ matches your categories." },
  // B-80 (approved D-31): this buyer switch also carries the RFQ-expired notice (CRON-03).
  "quotation.received": {
    label: "Quotations and RFQ deadlines",
    hint: "A supplier quotes on your RFQ, or your RFQ's deadline passes.",
  },
  "quotation.decision": {
    label: "Quotation decisions",
    hint: "A quotation is accepted, rejected or not selected.",
  },
  "order.status": { label: "Order updates", hint: "An order changes status." },
  "order.rejected": { label: "Rejected orders", hint: "A supplier rejects an order request." },
  "order.delivery_confirmed": {
    label: "Delivery confirmed",
    hint: "Delivery of an order is confirmed.",
  },
  "shipment.status": {
    label: "Shipment updates",
    hint: "A shipment changes status or gets tracking.",
  },
  "shipment.delay": { label: "Shipment delays", hint: "A shipment's ETA moves later." },
  "payment.status": { label: "Payment updates", hint: "A payment or clearance status changes." },
  "verification.status": {
    label: "Verification updates",
    hint: "Your verification case changes status.",
  },
  "product.moderation": {
    label: "Product reviews",
    hint: "A product is approved, rejected or needs changes.",
  },
  "dispute.status": {
    label: "Dispute updates",
    hint: "A dispute changes status or gets a new message.",
  },
  "ticket.status": {
    label: "Support ticket updates",
    hint: "Support replies to or updates your ticket.",
  },
  "saved_search.alert": {
    label: "Saved search alerts",
    hint: "New products match a saved search.",
  },
  "system.alert": { label: "System notices", hint: "Important notices about your account." },
};
const AUDIENCE_LABELS: Record<NotificationAudience, string> = {
  buyer: "Buyer",
  supplier: "Supplier",
  staff: "Staff",
};

interface Row {
  event: NotificationPreferenceRow["event"];
  audiences: NotificationAudience[];
  inApp: boolean;
  email: boolean;
}

/** Preferences are stored per user and event (NPREF-02 takes the event only), so one row per event. */
function toRows(items: readonly NotificationPreferenceRow[]): Row[] {
  const out = new Map<string, Row>();
  for (const it of items) {
    const cur = out.get(it.event);
    if (cur) {
      if (!cur.audiences.includes(it.audience)) cur.audiences.push(it.audience);
    } else {
      out.set(it.event, {
        event: it.event,
        audiences: [it.audience],
        inApp: it.inApp,
        email: it.email,
      });
    }
  }
  return [...out.values()];
}

/**
 * WF-029 "Notifications" (spec 04 §13 matrix event × email/in-app; BR-NOT-17). NPREF-01 reads, NPREF-02 saves the
 * changed rows only. Security and account emails are always sent and are not listed (contract).
 */
export function NotificationSettings() {
  const prefs = useResource(getNotificationPreferences);
  if (prefs.res.state === "loading")
    return <PanelSkeleton label="Loading your notification settings" />;
  if (prefs.res.state === "error") {
    return (
      <PanelLoadFailure
        failure={prefs.res.failure}
        onRetry={() => void prefs.reload()}
        resource="your notification settings"
        next={NEXT}
      />
    );
  }
  const items = prefs.res.data.items;
  return (
    <NotificationForm
      key={JSON.stringify(items)}
      rows={toRows(items)}
      onSaved={(data) => prefs.set(data)}
    />
  );
}

function NotificationForm({
  rows: initial,
  onSaved,
}: {
  rows: Row[];
  onSaved: (d: { items: NotificationPreferenceRow[] }) => void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const changed = rows.filter(
    (r, i) => r.inApp !== initial[i]!.inApp || r.email !== initial[i]!.email,
  );
  const dirty = changed.length > 0;
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);
  const multi = new Set(rows.flatMap((r) => r.audiences)).size > 1;

  const set = (event: string, key: "inApp" | "email", v: boolean) =>
    setRows((prev) => prev.map((r) => (r.event === event ? { ...r, [key]: v } : r)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!dirty) {
      toast.toast({
        tone: "info",
        title: "Nothing to save",
        description: "You haven't changed anything yet.",
      });
      return;
    }
    setBusy(true);
    const r = await updateNotificationPreferences({
      items: changed.map((x) => ({ event: x.event, inApp: x.inApp, email: x.email })),
    });
    setBusy(false);
    if (r.ok) {
      toast.toast({ tone: "success", title: "Notification settings saved" });
      onSaved(r.data);
      return;
    }
    setFailure(r);
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      data-testid="notification-settings"
    >
      {failure ? (
        <div data-testid="notifications-error">
          {failure.status === 401 ? (
            <SessionExpired next={NEXT} />
          ) : (
            <InlineAlert tone="error" title="Your changes weren't saved">
              {describeFailure(failure)}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <Card as="section" aria-labelledby="npref-title" className="flex flex-col gap-4">
        <CardHeader
          title={<span id="npref-title">Notification preferences</span>}
          subtitle="Choose where each update reaches you. Sign-in codes, password resets and invitations are always emailed."
        />
        {rows.length === 0 ? (
          <EmptyState
            title="No notifications to set up yet"
            description="Settings appear here for the updates your account can receive."
            headingLevel={3}
          />
        ) : (
          <table className="w-full border-collapse text-left" data-testid="npref-table">
            <caption className="sr-only">Notification channels for each update</caption>
            <thead className="@max-2xl:sr-only">
              <tr>
                <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">
                  Update
                </th>
                <th scope="col" className="t-label-caps w-28 px-3 py-2 text-ink-muted">
                  In-app
                </th>
                <th scope="col" className="t-label-caps w-28 px-3 py-2 text-ink-muted">
                  Email
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const meta = EVENT_LABELS[r.event] ?? { label: r.event, hint: "" };
                return (
                  <tr
                    key={r.event}
                    data-testid="npref-row"
                    data-event={r.event}
                    className="border-t border-line @max-2xl:flex @max-2xl:flex-col @max-2xl:gap-1 @max-2xl:py-3"
                  >
                    <th
                      scope="row"
                      className="px-3 py-3 align-middle font-normal @max-2xl:px-0 @max-2xl:py-0"
                    >
                      <span className="t-body-strong block text-ink">{meta.label}</span>
                      <span className="t-small block text-ink-muted">
                        {meta.hint}
                        {multi
                          ? ` Applies to: ${r.audiences.map((a) => AUDIENCE_LABELS[a]).join(", ")}.`
                          : ""}
                      </span>
                    </th>
                    <td className="px-3 py-2 align-middle @max-2xl:px-0 @max-2xl:py-0">
                      <Checkbox
                        label={
                          <>
                            <span className="@2xl:sr-only">In-app</span>
                            <span className="sr-only">: {meta.label}</span>
                          </>
                        }
                        checked={r.inApp}
                        onCheckedChange={(v) => set(r.event, "inApp", v === true)}
                      />
                    </td>
                    <td className="px-3 py-2 align-middle @max-2xl:px-0 @max-2xl:py-0">
                      <Checkbox
                        label={
                          <>
                            <span className="@2xl:sr-only">Email</span>
                            <span className="sr-only">: {meta.label}</span>
                          </>
                        }
                        checked={r.email}
                        onCheckedChange={(v) => set(r.event, "email", v === true)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      <UnsavedBar dirty={dirty} busy={busy} testId="npref" onDiscard={() => setRows(initial)} />
      <UnsavedChangesDialog {...dialogProps} formName="Notifications" />
    </form>
  );
}
