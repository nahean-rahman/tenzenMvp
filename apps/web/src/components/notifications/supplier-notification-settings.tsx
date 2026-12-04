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
  type NotificationPreferenceRow,
} from "@/components/buyer/api";
import { EVENT_LABELS } from "@/components/buyer/notification-settings";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "@/components/buyer/states";
import { UnsavedBar } from "@/components/buyer/unsaved-bar";
import { IMPERSONATION_READ_ONLY_TEXT, isImpersonationReadOnly } from "./http";

const NEXT = "/supplier/settings/notifications";
const EXIT = { href: "/supplier", label: "Go to Supplier Dashboard" };

/** Supplier-side wording where the shared label reads from the buyer's side. */
const SUPPLIER_LABELS: Partial<Record<NotificationPreferenceRow["event"], { label: string; hint: string }>> = {
  "order.status": {
    label: "Orders",
    hint: "A new order request arrives or an order changes status.",
  },
  "quotation.decision": {
    label: "Quotation accepted / not selected",
    hint: "A buyer accepts, rejects or does not select your quotation.",
  },
  "product.moderation": { label: "Product approved / rejected", hint: "A product is approved, rejected or needs changes." },
  "verification.status": {
    label: "Verification",
    hint: "Your verification case changes status or a document is about to expire.",
  },
  "payment.status": { label: "Payments and settlements", hint: "A payment clears or a settlement is paid." },
  "dispute.status": { label: "Disputes", hint: "A dispute on one of your orders is opened or updated." },
};

interface Row {
  event: NotificationPreferenceRow["event"];
  inApp: boolean;
  email: boolean;
}

/** One row per event (NPREF-02 takes the event only); the supplier page lists the events a supplier receives. */
export function supplierRows(items: readonly NotificationPreferenceRow[]): Row[] {
  const supplier = items.filter((i) => i.audience === "supplier");
  const source = supplier.length ? supplier : items;
  const out = new Map<string, Row>();
  for (const it of source) if (!out.has(it.event)) out.set(it.event, { event: it.event, inApp: it.inApp, email: it.email });
  return [...out.values()];
}

/**
 * WF-055 Notification Preferences (05 §13; BR-NOT-17 event × email / in-app). NPREF-01 reads, NPREF-02 saves the
 * changed rows. SMS is shown and disabled, "Later" (BR-NOT-16). The "Order auto-cancel warning" row exists only with
 * FF_NOTIFY_EXTRA (BR-NOT-19, B-36): it is delivered under Orders, so with the flag on the Orders row says so, and with
 * it off nothing mentions it (scope G4). Sign-in codes and invitations are always emailed and not listed.
 */
export function SupplierNotificationSettings({ autoCancelWarning, readOnly }: { autoCancelWarning: boolean; readOnly: boolean }) {
  const prefs = useResource(getNotificationPreferences);
  if (prefs.res.state === "loading") return <PanelSkeleton label="Loading your notification settings" />;
  if (prefs.res.state === "error") {
    return (
      <PanelLoadFailure
        failure={prefs.res.failure}
        onRetry={() => void prefs.reload()}
        resource="your notification settings"
        next={NEXT}
        exit={EXIT}
      />
    );
  }
  const items = prefs.res.data.items;
  return (
    <PreferencesForm
      key={JSON.stringify(items)}
      rows={supplierRows(items)}
      autoCancelWarning={autoCancelWarning}
      readOnly={readOnly}
      onSaved={(d) => prefs.set(d)}
    />
  );
}

function PreferencesForm({
  rows: initial,
  autoCancelWarning,
  readOnly,
  onSaved,
}: {
  rows: Row[];
  autoCancelWarning: boolean;
  readOnly: boolean;
  onSaved: (d: { items: NotificationPreferenceRow[] }) => void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const changed = rows.filter((r, i) => r.inApp !== initial[i]!.inApp || r.email !== initial[i]!.email);
  const dirty = changed.length > 0;
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);

  const set = (event: string, key: "inApp" | "email", v: boolean) =>
    setRows((prev) => prev.map((r) => (r.event === event ? { ...r, [key]: v } : r)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (readOnly) return;
    if (!dirty) {
      toast.toast({ tone: "info", title: "Nothing to save", description: "You haven't changed anything yet." });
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

  const label = (event: Row["event"]) => SUPPLIER_LABELS[event] ?? EVENT_LABELS[event] ?? { label: event, hint: "" };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6" data-testid="supplier-notification-settings">
      {failure ? (
        <div data-testid="notifications-error">
          {failure.status === 401 ? (
            <SessionExpired next={NEXT} />
          ) : (
            <InlineAlert tone="error" title="Your changes weren't saved">
              {isImpersonationReadOnly(failure) ? IMPERSONATION_READ_ONLY_TEXT : describeFailure(failure)}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <Card as="section" aria-labelledby="snpref-title" className="flex flex-col gap-4">
        <CardHeader
          title={<span id="snpref-title">Notification Preferences</span>}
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
            <caption className="sr-only">Notification channels for each update. SMS is not available yet.</caption>
            <thead className="@max-2xl:sr-only">
              <tr>
                <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">
                  Event
                </th>
                <th scope="col" className="t-label-caps w-24 px-3 py-2 text-ink-muted">
                  Email
                </th>
                <th scope="col" className="t-label-caps w-24 px-3 py-2 text-ink-muted">
                  In-app
                </th>
                <th scope="col" className="t-label-caps w-24 px-3 py-2 text-ink-muted">
                  SMS
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const meta = label(r.event);
                return (
                  <tr
                    key={r.event}
                    data-testid="npref-row"
                    data-event={r.event}
                    className="border-t border-line @max-2xl:flex @max-2xl:flex-col @max-2xl:gap-1 @max-2xl:py-3"
                  >
                    <th scope="row" className="px-3 py-3 align-middle font-normal @max-2xl:px-0 @max-2xl:py-0">
                      <span className="t-body-strong block text-ink">{meta.label}</span>
                      <span className="t-small block text-ink-muted">
                        {meta.hint}
                        {r.event === "order.status" && autoCancelWarning ? (
                          <span data-testid="npref-auto-cancel-warning">
                            {" "}
                            Includes the order auto-cancel warning before an unaccepted order expires.
                          </span>
                        ) : null}
                      </span>
                    </th>
                    <td className="px-3 py-2 align-middle @max-2xl:px-0 @max-2xl:py-0">
                      <Checkbox
                        label={
                          <>
                            <span className="@2xl:sr-only">Email</span>
                            <span className="sr-only">: {meta.label}</span>
                          </>
                        }
                        checked={r.email}
                        disabled={readOnly}
                        onCheckedChange={(v) => set(r.event, "email", v === true)}
                      />
                    </td>
                    <td className="px-3 py-2 align-middle @max-2xl:px-0 @max-2xl:py-0">
                      <Checkbox
                        label={
                          <>
                            <span className="@2xl:sr-only">In-app</span>
                            <span className="sr-only">: {meta.label}</span>
                          </>
                        }
                        checked={r.inApp}
                        disabled={readOnly}
                        onCheckedChange={(v) => set(r.event, "inApp", v === true)}
                      />
                    </td>
                    <td className="px-3 py-2 align-middle @max-2xl:px-0 @max-2xl:py-0" data-testid="npref-sms">
                      <Checkbox
                        label={
                          <>
                            <span className="text-ink-muted">
                              <span className="@2xl:sr-only">SMS </span>Later
                            </span>
                            <span className="sr-only">: SMS for {meta.label} is not available yet</span>
                          </>
                        }
                        checked={false}
                        disabled
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      {readOnly ? null : (
        <UnsavedBar dirty={dirty} busy={busy} testId="npref" saveLabel="Save Settings" onDiscard={() => setRows(initial)} />
      )}
      <UnsavedChangesDialog {...dialogProps} formName="Notification Preferences" />
    </form>
  );
}
