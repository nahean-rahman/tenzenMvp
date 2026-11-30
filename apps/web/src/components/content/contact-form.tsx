"use client";
import { Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  FormField,
  InlineAlert,
  Input,
  Textarea,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { SubmitButton } from "@/components/auth/submit-button";
import { useForm } from "@/components/auth/use-form";
import {
  describeFailure,
  issuesByPath,
  sendContactRequest,
  type ApiFailure,
} from "@/components/buyer/api";

type Key = "name" | "email" | "subject" | "message";
const LABELS: Record<Key, string> = {
  name: "Your name",
  email: "Email",
  subject: "Subject",
  message: "Message",
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * WF-130 "Send Us a Message" (CONT-01). Rendered only while FF_CONTACT_FORM_TICKETS is on (proposed BR-ADM-06, B-35,
 * CTO decision D4); the page shows the contact placeholders alone while it is off. Validation mirrors
 * `contactRequestCreateSchema`; `website` is the honeypot (visually hidden, skipped by keyboard and screen readers).
 */
export function ContactForm({ defaults }: { defaults: { name: string; email: string } }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [sent, setSent] = useState<{ ticketId: string | null } | null>(null);
  const [honeypot, setHoneypot] = useState("");
  const form = useForm<Key>(
    { name: defaults.name, email: defaults.email, subject: "", message: "" },
    {
      name: (v) =>
        !v.trim()
          ? "Enter your name."
          : v.trim().length > 120
            ? "Use 120 characters or fewer."
            : null,
      email: (v) =>
        EMAIL_RE.test(v.trim()) ? null : "Enter an email address like name@company.com.",
      subject: (v) => (v.trim().length > 160 ? "Use 160 characters or fewer." : null),
      message: (v) =>
        v.trim().length < 10
          ? "Write at least 10 characters so we can help."
          : v.trim().length > 5000
            ? "Use 5,000 characters or fewer."
            : null,
    },
  );
  const { dialogProps } = useUnsavedChangesGuard(form.dirty && !busy && !sent);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!form.submitAttempt()) return;
    setBusy(true);
    const subject = form.values.subject.trim();
    const r = await sendContactRequest({
      name: form.values.name.trim(),
      email: form.values.email.trim(),
      message: form.values.message.trim(),
      ...(subject ? { subject } : {}),
      ...(honeypot ? { website: honeypot } : {}),
    });
    setBusy(false);
    if (r.ok) {
      setSent({ ticketId: r.data.ticketId });
      return;
    }
    if (r.status === 422 && r.issues.length && form.setServerErrors(issuesByPath(r.issues)) > 0)
      return;
    setFailure(r);
  };

  if (sent) {
    return (
      <div data-testid="contact-sent" tabIndex={-1} ref={(el) => el?.focus()}>
        <InlineAlert tone="success" title="Message sent">
          {sent.ticketId
            ? `Thanks. Your message is ticket ${sent.ticketId}; we reply by email.`
            : "Thanks. We received your message and reply by email."}
        </InlineAlert>
      </div>
    );
  }

  return (
    <>
      {failure ? (
        <div data-testid="contact-error">
          <InlineAlert tone="error" title="Your message wasn't sent">
            {failure.status === 404
              ? "The contact form isn't available right now. Use the Help Center instead."
              : describeFailure(failure, "send")}
          </InlineAlert>
        </div>
      ) : null}
      <ErrorSummary items={form.summary(LABELS)} />
      <form
        {...form.formProps}
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4"
        data-testid="contact-form"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label={LABELS.name} error={form.error("name")} required>
            <Input {...form.input("name")} autoComplete="name" maxLength={120} />
          </FormField>
          <FormField label={LABELS.email} error={form.error("email")} required>
            <Input {...form.input("email")} type="email" autoComplete="email" maxLength={254} />
          </FormField>
        </div>
        <FormField label={LABELS.subject} optional error={form.error("subject")}>
          <Input {...form.input("subject")} maxLength={160} />
        </FormField>
        <FormField label={LABELS.message} error={form.error("message")} required>
          <Textarea rows={6} {...form.input("message")} maxLength={5000} />
        </FormField>
        <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
          <label>
            Website
            <input
              tabIndex={-1}
              autoComplete="off"
              name="website"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
            />
          </label>
        </div>
        <div className="flex justify-end">
          <SubmitButton
            variant="primary"
            loading={busy}
            iconLeft={<Send aria-hidden="true" size={16} />}
            data-testid="contact-submit"
          >
            Send Message
          </SubmitButton>
        </div>
      </form>
      <UnsavedChangesDialog {...dialogProps} formName="Contact message" />
    </>
  );
}
