"use client";
// Supplier copy of the WF-030 requester ticket screen for `/supplier/support` (F-SUP-08; RTKT-01…04, spec 03 §D).
// Same API and behaviour as the buyer screen in components/buyer (the RTKT endpoints scope to the active
// workspace); only the routes differ. Consolidate with the buyer file when that lane takes a base-path prop.
import { Send } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { TICKET_CATEGORIES } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  FormField,
  InlineAlert,
  Input,
  Select,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  type UploadItem,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { SubmitButton } from "@/components/auth/submit-button";
import { useForm } from "@/components/auth/use-form";
import {
  createMyTicket,
  describeFailure,
  issuesByPath,
  type ApiFailure,
  type TicketCategory,
} from "@/components/buyer/api";
import { SessionExpired } from "@/components/buyer/states";
import { attachmentState, TicketAttachments } from "@/components/buyer/ticket-attachments";
import { TICKET_CATEGORY_LABELS } from "@/components/buyer/ticket-labels";

const NEXT = "/supplier/support/new";
type Key = "category" | "subject" | "description" | "relatedOrderId";
const LABELS: Record<Key, string> = {
  category: "Topic",
  subject: "Subject",
  description: "Message",
  relatedOrderId: "Order ID",
};

/**
 * WF-030 "Contact Support" form at `/supplier/support/new` (RTKT-02; spec 07 "Create ticket": category, subject,
 * description, related order, attachments). The ticket starts Open (BR-TKT-01); on success the detail page opens.
 * `fromTicket` pre-fills the subject when a closed ticket is followed up ("Create a new ticket", B-64).
 */
export function SupplierTicketNew({
  workspaceKey,
  fromTicket,
  readOnly = false,
}: {
  workspaceKey: string | null;
  fromTicket?: string | null;
  /** A staff "view as" session (BR-IMP-02): the form shows the read-only notice and cannot be sent. */
  readOnly?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const form = useForm<Key>(
    {
      category: "",
      subject: fromTicket ? `Follow-up to ${fromTicket}` : "",
      description: "",
      relatedOrderId: "",
    },
    {
      category: (v) => (v ? null : "Choose the topic that fits best."),
      subject: (v) =>
        v.trim().length < 3
          ? "Enter a short subject (at least 3 characters)."
          : v.trim().length > 160
            ? "Use 160 characters or fewer."
            : null,
      description: (v) =>
        v.trim().length < 10
          ? "Describe the problem in at least 10 characters."
          : v.trim().length > 5000
            ? "Use 5,000 characters or fewer."
            : null,
      relatedOrderId: (v) =>
        v.trim() && !/^ORD-[0-9]{4,8}$/i.test(v.trim())
          ? "Enter an order ID like ORD-24018."
          : null,
    },
  );
  const att = attachmentState(items);
  const dirty = form.dirty || items.length > 0;
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setFailure(null);
    setAttachError(null);
    if (!form.submitAttempt()) return;
    if (att.uploading) {
      setAttachError("Wait for the attachments to finish uploading.");
      return;
    }
    setBusy(true);
    const order = form.values.relatedOrderId.trim().toUpperCase();
    const r = await createMyTicket({
      category: form.values.category as TicketCategory,
      subject: form.values.subject.trim(),
      description: form.values.description.trim(),
      ...(order ? { relatedOrderId: order } : {}),
      ...(att.uploadIds.length ? { attachmentUploadIds: att.uploadIds } : {}),
    });
    if (r.ok) {
      toast.toast({
        tone: "success",
        title: `Ticket ${r.data.id} created`,
        description: "Support will reply here.",
      });
      router.push(`/supplier/support/${r.data.id}`);
      return;
    }
    setBusy(false);
    if (r.status === 422 && r.issues.length) {
      const errs = issuesByPath(r.issues);
      if (errs.relatedOrderId)
        errs.relatedOrderId = "We couldn't find this order in your account. Check the ID.";
      const attach = Object.entries(errs).find(([k]) => k.startsWith("attachmentUploadIds"));
      if (attach)
        setAttachError("One of the attachments couldn't be used. Remove it and upload it again.");
      if (form.setServerErrors(errs) > 0 || attach) return;
    }
    setFailure(r);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6" data-testid="ticket-new">
      <Breadcrumbs
        items={[{ label: "Support", href: "/supplier/support" }, { label: "New Ticket" }]}
      />
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">Contact Support</h1>
        <p className="t-body-lg text-ink-muted">
          Tell us what happened. We reply on this ticket and notify you when we do.
        </p>
      </header>
      {readOnly ? (
        <div data-testid="read-only-notice">
          <InlineAlert tone="info" title="Read-only view">
            You are viewing this account as another user. Sending a ticket is turned off and this
            session is audit-logged.
          </InlineAlert>
        </div>
      ) : null}
      {failure ? (
        <div data-testid="ticket-new-error">
          {failure.status === 401 ? (
            <SessionExpired next={NEXT} />
          ) : (
            <InlineAlert tone="error" title="Your ticket wasn't sent">
              {describeFailure(failure, "send")}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <ErrorSummary items={form.summary(LABELS)} />
      <Card>
        <form
          {...form.formProps}
          noValidate
          onSubmit={submit}
          className="flex flex-col gap-5"
          data-testid="ticket-form"
        >
          <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
            <FormField label={LABELS.category} error={form.error("category")} required>
              <Select
                name="category"
                placeholder="Choose a topic"
                options={TICKET_CATEGORIES.map((c) => ({
                  value: c,
                  label: TICKET_CATEGORY_LABELS[c],
                }))}
                value={form.values.category || undefined}
                onValueChange={(v) => form.set("category", v)}
                invalid={!!form.error("category")}
              />
            </FormField>
            <FormField
              label={LABELS.relatedOrderId}
              optional
              hint="If it's about an order, e.g. ORD-24018."
              error={form.error("relatedOrderId")}
            >
              <Input
                {...form.input("relatedOrderId")}
                autoCapitalize="characters"
                spellCheck={false}
              />
            </FormField>
          </div>
          <FormField label={LABELS.subject} error={form.error("subject")} required>
            <Input {...form.input("subject")} maxLength={160} data-testid="ticket-subject" />
          </FormField>
          <FormField
            label={LABELS.description}
            hint="What happened, what you expected, and any IDs involved."
            error={form.error("description")}
            required
          >
            <Textarea
              rows={6}
              {...form.input("description")}
              maxLength={5000}
              data-testid="ticket-description"
            />
          </FormField>
          <div className="flex flex-col gap-2">
            <p className="t-body-strong text-ink">
              Attachments <span className="font-normal text-ink-muted">(optional, up to 5)</span>
            </p>
            <TicketAttachments workspaceKey={workspaceKey} onChange={setItems} resetKey={0} />
            {attachError ? (
              <p
                className="t-small text-error-strong"
                role="alert"
                data-testid="ticket-attach-error"
              >
                {attachError}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col-reverse gap-3 @2xl:flex-row @2xl:justify-end">
            <Button asChild variant="ghost">
              <Link href="/supplier/support">Cancel</Link>
            </Button>
            <SubmitButton
              variant="primary"
              loading={busy}
              disabled={readOnly}
              iconLeft={<Send aria-hidden="true" size={16} />}
              data-testid="ticket-submit"
            >
              Submit Ticket
            </SubmitButton>
          </div>
        </form>
      </Card>
      <UnsavedChangesDialog {...dialogProps} formName="Support ticket" />
    </div>
  );
}
