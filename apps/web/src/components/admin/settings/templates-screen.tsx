"use client";
// `/admin/settings/notifications` Notification templates (06 §14 "Templates (email / in-app) per event"; F-ADM-33;
// NTPL-01/02; ADR-011 item 7, scope S7). One template per event and channel; plain text with `{{placeholder}}` tokens
// from the registry (unknown tokens → 422). In-app notices have no subject; e-mail needs one. "Reset to Default"
// restores the registry text. Every edit is audit-logged. Staging sends no real e-mail (BR-NOT-18 sandbox).
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Pencil, RotateCcw, Search } from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Select,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  type Column,
} from "@tenzen/ui";
import { NOTIFICATION_EVENT_KEYS, formatDate } from "@tenzen/shared";
import { describeFailure } from "@/components/admin/common/api";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import {
  listNotificationTemplates,
  updateNotificationTemplate,
  type NotificationTemplate,
  type NotificationTemplateChannel,
  type TemplateQuery,
} from "./api";

const NEXT = "/admin/settings/notifications";
const CHANNEL_LABEL: Record<NotificationTemplateChannel, string> = { in_app: "In-app", email: "Email" };

/** `order.delivery_confirmed` → `Order · Delivery confirmed`. */
export function eventLabel(key: string): string {
  const [head = key, ...rest] = key.split(".");
  const cap = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  return rest.length ? `${cap(head)} · ${cap(rest.join(" "))}` : cap(head);
}

export function TemplatesScreen() {
  const toast = useToast();
  const [q, setQ] = useState<TemplateQuery>({});
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<NotificationTemplate | null>(null);
  const list = useResource(() => listNotificationTemplates(q), [q]);
  const res = list.res;

  const columns: Column<NotificationTemplate>[] = [
    {
      id: "event",
      header: "Event",
      hideable: false,
      mobile: "title",
      cell: (t) => (
        <span className="flex flex-col">
          <span className="font-semibold text-ink">{eventLabel(t.eventKey)}</span>
          <span className="t-mono-caps text-ink-muted">{t.eventKey}</span>
        </span>
      ),
    },
    { id: "channel", header: "Channel", mobile: "field", cell: (t) => CHANNEL_LABEL[t.channel] },
    {
      id: "text",
      header: "Wording",
      mobile: "field",
      cell: (t) => (
        <span className="t-small line-clamp-2 break-words text-ink">{t.subject ? `${t.subject} — ${t.body}` : t.body}</span>
      ),
    },
    {
      id: "state",
      header: "Status",
      mobile: "status",
      cell: (t) => (t.isDefault ? <Badge tone="neutral">Default</Badge> : <Badge tone="info">Edited</Badge>),
    },
    {
      id: "updated",
      header: "Last changed",
      mobile: "field",
      cell: (t) => (t.isDefault ? "—" : `${formatDate(t.updatedAt)}${t.updatedBy ? ` · ${t.updatedBy.name}` : ""}`),
    },
  ];

  return (
    <div className="flex flex-col gap-6" data-testid="notification-templates">
      <PageHeader
        title="Notification Templates"
        subtitle="The wording of in-app notices and emails per event. Changes apply to the next notice and are audit-logged."
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQ((cur) => ({ ...cur, q: text.trim() || null }));
        }}
        className="grid gap-3 rounded-lg border border-line bg-surface-raised p-4 md:grid-cols-3"
        aria-label="Filter templates"
        data-testid="templates-filters"
      >
        <FormField label="Event">
          <Select
            options={[{ value: "all", label: "All events" }, ...NOTIFICATION_EVENT_KEYS.map((k) => ({ value: k, label: eventLabel(k) }))]}
            value={q.eventKey ?? "all"}
            onValueChange={(v) => setQ((cur) => ({ ...cur, eventKey: v === "all" ? null : v }))}
            aria-label="Event"
          />
        </FormField>
        <FormField label="Channel">
          <Select
            options={[
              { value: "all", label: "All channels" },
              { value: "in_app", label: "In-app" },
              { value: "email", label: "Email" },
            ]}
            value={q.channel ?? "all"}
            onValueChange={(v) => setQ((cur) => ({ ...cur, channel: v === "all" ? null : (v as NotificationTemplateChannel) }))}
            aria-label="Channel"
          />
        </FormField>
        <FormField label="Search">
          <div className="flex gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} data-testid="templates-search" />
            <Button type="submit" variant="secondary" aria-label="Search templates">
              <Search aria-hidden="true" size={16} />
            </Button>
          </div>
        </FormField>
      </form>

      {res.state === "loading" ? (
        <ListSkeleton label="Loading notification templates" columns={5} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void list.reload()} resource="notification templates" next={NEXT} />
      ) : (
        <DataTable
          label="Notification templates"
          columns={columns}
          rows={res.data.items}
          getRowId={(t) => t.id}
          getRowLabel={(t) => `${eventLabel(t.eventKey)}, ${CHANNEL_LABEL[t.channel]}`}
          tableFrom="3xl"
          columnToggle={false}
          rowActions={(t) => (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditing(t)}
              aria-label={`Edit ${eventLabel(t.eventKey)} ${CHANNEL_LABEL[t.channel]} template`}
              data-testid="template-edit"
            >
              <Pencil aria-hidden="true" size={14} /> Edit
            </Button>
          )}
          empty={
            <EmptyState
              headingLevel={2}
              title="No templates match"
              description="Try another event, channel or search."
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setText("");
                    setQ({});
                  }}
                >
                  Clear Filters
                </Button>
              }
            />
          }
        />
      )}

      {editing ? (
        <TemplateEditor
          template={editing}
          onClose={() => setEditing(null)}
          onSaved={(t, reset) => {
            setEditing(null);
            toast.toast({
              tone: "success",
              title: reset ? "Template reset to default" : "Template saved",
              description: `${eventLabel(t.eventKey)} (${CHANNEL_LABEL[t.channel]}). Recorded in the audit log.`,
            });
            void list.reload({ quiet: true });
          }}
        />
      ) : null}
    </div>
  );
}

function TemplateEditor({
  template,
  onClose,
  onSaved,
}: {
  template: NotificationTemplate;
  onClose: () => void;
  onSaved: (t: NotificationTemplate, reset: boolean) => void;
}) {
  const email = template.channel === "email";
  const initial = useMemo(() => ({ subject: template.subject ?? "", body: template.body }), [template]);
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const dirty = draft.subject !== initial.subject || draft.body !== initial.body;

  const close = () => {
    if (dirty && !busy) setAskDiscard(true);
    else onClose();
  };

  const send = async (body: { subject?: string | null; body?: string; resetToDefault?: boolean }) => {
    setBusy(true);
    setFormError(null);
    const r = await updateNotificationTemplate(template.id, body);
    setBusy(false);
    if (r.ok) {
      onSaved(r.data, body.resetToDefault === true);
      return;
    }
    const fe: Record<string, string> = {};
    for (const i of r.issues) {
      const k = i.path.replace(/^body\./, "");
      fe[k] ??= i.message;
    }
    setErrors(fe);
    setFormError(describeFailure(r));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (email && !draft.subject.trim()) errs.subject = "Email templates need a subject.";
    if (draft.subject.length > 160) errs.subject = "Keep the subject to 160 characters.";
    if (!draft.body.trim()) errs.body = "Enter the message text.";
    if (draft.body.length > 5000) errs.body = "Keep the message to 5,000 characters.";
    setErrors(errs);
    if (Object.keys(errs).length) {
      setFormError("Check the highlighted fields.");
      return;
    }
    if (!dirty) {
      onClose();
      return;
    }
    void send(email ? { subject: draft.subject.trim(), body: draft.body.trim() } : { body: draft.body.trim() });
  };

  const insert = (token: string) => {
    const el = bodyRef.current;
    const t = `{{${token}}}`;
    if (!el) {
      setDraft((d) => ({ ...d, body: d.body + t }));
      return;
    }
    const start = el.selectionStart ?? draft.body.length;
    const end = el.selectionEnd ?? start;
    const nextBody = draft.body.slice(0, start) + t + draft.body.slice(end);
    setDraft((d) => ({ ...d, body: nextBody }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + t.length, start + t.length);
    });
  };

  return (
    <>
      <Drawer
        open
        onOpenChange={(o) => {
          if (!o) close();
        }}
        title={`${eventLabel(template.eventKey)} · ${CHANNEL_LABEL[template.channel]}`}
        description={template.isDefault ? "Using the default wording." : "Edited wording."}
        width="lg"
        initialFocus={() => (email ? firstRef.current : bodyRef.current)}
        footer={
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="ghost" onClick={() => setAskReset(true)} disabled={busy || template.isDefault} data-testid="template-reset">
              <RotateCcw aria-hidden="true" size={14} /> Reset to Default
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" form="template-editor" loading={busy} data-testid="template-save">
                Save Template
              </Button>
            </div>
          </div>
        }
      >
        <form id="template-editor" onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="template-editor">
          {formError ? (
            <InlineAlert tone="error" title="The template was not saved">
              {formError}
            </InlineAlert>
          ) : null}
          {email ? (
            <FormField label="Subject" required error={errors.subject}>
              <Input
                ref={firstRef}
                value={draft.subject}
                onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
                maxLength={160}
                data-testid="template-subject"
              />
            </FormField>
          ) : null}
          <FormField label="Message" required error={errors.body} hint="Plain text. Use the placeholders below for record details.">
            <Textarea
              ref={bodyRef}
              value={draft.body}
              onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
              rows={8}
              maxLength={5000}
              data-testid="template-body"
            />
          </FormField>
          <div className="flex flex-col gap-2" data-testid="template-placeholders">
            <p className="t-small font-semibold text-ink-muted">Insert a placeholder</p>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {template.placeholders.map((p) => (
                <li key={p}>
                  <Button type="button" variant="secondary" size="sm" onClick={() => insert(p)} aria-label={`Insert placeholder ${p}`}>
                    <span className="font-mono">{`{{${p}}}`}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </form>
      </Drawer>
      <ConfirmDialog
        open={askReset}
        onOpenChange={setAskReset}
        title="Reset this template to the default wording?"
        description="Your edited wording is replaced by the platform default for this event and channel."
        confirmLabel="Reset Template"
        onConfirm={async () => {
          setAskReset(false);
          await send({ resetToDefault: true });
        }}
      />
      <UnsavedChangesDialog
        open={askDiscard}
        formName="Notification template"
        onKeepEditing={() => setAskDiscard(false)}
        onDiscard={() => {
          setAskDiscard(false);
          onClose();
        }}
      />
    </>
  );
}
