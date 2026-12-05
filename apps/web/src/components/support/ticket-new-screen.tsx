"use client";
// `/support/tickets/new` create a ticket on behalf of a user (spec 07 "Create ticket"; F-SUPP-10; TKT-03, TKT-14 user
// lookup, UPL `ticket_attachment`). Channel ∈ Email, Phone, Chat, Internal (BR-TKT-12; `web` is self-service only).
// Requester: an active user found by name or e-mail; workspace (buyer / supplier company) is optional and checked by
// the server. Optional related record (order / shipment / RFQ / inquiry ID), priority (default Medium), assignee.
import { deferFocus } from "@tenzen/ui/focus";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Search, X } from "lucide-react";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITY_VALUES,
  TICKET_RELATED_TYPE_VALUES,
  type LookupResult,
  type SupportTicketCreateInput,
  type TicketPriority,
} from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  FormField,
  Input,
  RadioGroup,
  Select,
  Textarea,
  UnsavedChangesDialog,
  ticketCategoryLabel,
  ticketPriorityLabel,
  useToast,
  useUnsavedChangesGuard,
  type UploadItem,
} from "@tenzen/ui";
import { attachmentState, TicketAttachments } from "@/components/buyer/ticket-attachments";
import { createTicket, listAgents, lookup, type ApiFailure } from "./api";
import { FormError, PageHeader, describeFailure, fieldErrors, useResource } from "./common";
import { CHANNEL_LABELS, humanise } from "./labels";

const NEXT = "/support/tickets/new";
type Channel = "email" | "phone" | "chat" | "internal";
type User = { id: string; name: string; email: string | null };
type LookupItem = LookupResult["groups"][number]["items"][number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function TicketNewScreen({
  initialRequester,
}: {
  /** Prefilled from the lookup quick view (`?requester=<uuid>&name=`). */
  initialRequester?: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [requester, setRequester] = useState<User | null>(
    initialRequester && UUID_RE.test(initialRequester.id)
      ? { id: initialRequester.id, name: initialRequester.name, email: null }
      : null,
  );
  const [workspace, setWorkspace] = useState<"none" | "buyer" | "supplier">("none");
  const [channel, setChannel] = useState<Channel | "">("");
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("medium");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [relatedType, setRelatedType] = useState("none");
  const [relatedId, setRelatedId] = useState("");
  const [assignee, setAssignee] = useState("none");
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const agents = useResource(() => listAgents(), []);
  const att = attachmentState(items);
  const errorRef = useRef<HTMLDivElement>(null);

  const dirty =
    !saved &&
    (!!subject.trim() || !!description.trim() || !!channel || !!category || items.length > 0 || (!!requester && !initialRequester));
  const { dialogProps, requestLeave } = useUnsavedChangesGuard(dirty && !busy);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const errs: Record<string, string> = {};
    if (!requester) errs.requesterUserId = "Find and choose the person the ticket is for.";
    if (!channel) errs.channel = "Choose how the request came in.";
    if (!category) errs.category = "Choose a category.";
    if (subject.trim().length < 3) errs.subject = "Write a subject (at least 3 characters).";
    if (description.trim().length < 10) errs.description = "Describe the request (at least 10 characters).";
    if (relatedType !== "none" && !relatedId.trim()) errs["related.id"] = "Enter the record ID, or choose no related record.";
    if (att.uploading) errs.attachments = "Wait for the attachments to finish uploading.";
    setErrors(errs);
    if (Object.keys(errs).length || !requester || !channel || !category) {
      deferFocus(() => errorRef.current?.querySelector<HTMLElement>("[aria-invalid='true']"));
      return;
    }
    const body: SupportTicketCreateInput = {
      requesterUserId: requester.id,
      ...(workspace !== "none" ? { workspace } : {}),
      channel,
      category: category as (typeof TICKET_CATEGORIES)[number],
      priority,
      subject: subject.trim(),
      description: description.trim(),
      ...(relatedType !== "none"
        ? { related: { type: relatedType as (typeof TICKET_RELATED_TYPE_VALUES)[number], id: relatedId.trim().toUpperCase() } }
        : {}),
      ...(assignee !== "none" ? { assigneeId: assignee } : {}),
      ...(att.uploadIds.length ? { attachmentUploadIds: att.uploadIds } : {}),
    };
    setBusy(true);
    const r = await createTicket(body);
    setBusy(false);
    if (r.ok) {
      setSaved(true);
      toast.toast({ tone: "success", title: `Ticket ${r.data.id} created`, description: "The requester is notified." });
      router.push(`/support/tickets/${r.data.id}`);
      return;
    }
    if (r.status === 422 && r.issues.length) {
      const fe = fieldErrors(r);
      setErrors(fe);
      deferFocus(() => errorRef.current?.querySelector<HTMLElement>("[aria-invalid='true']"));
      if (Object.keys(fe).some((k) => ["requesterUserId", "workspace", "channel", "category", "priority", "subject", "description", "related.id", "id", "type", "assigneeId", "attachmentUploadIds"].includes(k)))
        return;
    }
    setFailure(r);
  };

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-ticket-new">
      <PageHeader
        breadcrumb={<Breadcrumbs items={[{ label: "Tickets", href: "/support/tickets" }, { label: "New Ticket" }]} />}
        title="New Ticket"
        subtitle="Log a request that came in by e-mail, phone or chat, or an internal one, on behalf of a user."
      />
      <Card className="flex flex-col gap-6">
        <form noValidate onSubmit={submit} className="flex flex-col gap-6" data-testid="ticket-new-form">
          <div ref={errorRef} className="flex flex-col gap-6">
            <RequesterPicker
              value={requester}
              onChange={(u) => {
                setRequester(u);
                setErrors((e) => ({ ...e, requesterUserId: "" }));
              }}
              error={errors.requesterUserId || undefined}
            />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField label="Company workspace" optional hint="Links the ticket to the requester's buyer or supplier company." error={errors.workspace || undefined}>
                <Select
                  name="workspace"
                  value={workspace}
                  onValueChange={(v) => setWorkspace(v as "none" | "buyer" | "supplier")}
                  options={[
                    { value: "none", label: "No company" },
                    { value: "buyer", label: "Buyer company" },
                    { value: "supplier", label: "Supplier company" },
                  ]}
                  data-testid="ticket-new-workspace"
                />
              </FormField>
              <FormField label="Channel" required error={errors.channel || undefined}>
                <RadioGroup
                  name="channel"
                  orientation="horizontal"
                  value={channel}
                  onValueChange={(v) => setChannel(v as Channel)}
                  options={(["email", "phone", "chat", "internal"] as const).map((c) => ({ value: c, label: CHANNEL_LABELS[c] }))}
                />
              </FormField>
              <FormField label="Category" required error={errors.category || undefined}>
                <Select
                  name="category"
                  placeholder="Choose a category"
                  value={category || undefined}
                  onValueChange={setCategory}
                  invalid={!!errors.category}
                  options={TICKET_CATEGORIES.map((c) => ({ value: c, label: ticketCategoryLabel(c) }))}
                  data-testid="ticket-new-category"
                />
              </FormField>
              <FormField label="Priority" hint="Sets the SLA targets." error={errors.priority || undefined}>
                <Select
                  name="priority"
                  value={priority}
                  onValueChange={(v) => setPriority(v as TicketPriority)}
                  options={TICKET_PRIORITY_VALUES.map((p) => ({ value: p, label: ticketPriorityLabel(p) }))}
                  data-testid="ticket-new-priority"
                />
              </FormField>
            </div>
            <FormField label="Subject" required error={errors.subject || undefined}>
              <Input value={subject} maxLength={160} onChange={(e) => setSubject(e.target.value)} invalid={!!errors.subject} data-testid="ticket-new-subject" />
            </FormField>
            <FormField label="Description" required hint="Becomes the first message of the ticket, visible to the requester." error={errors.description || undefined}>
              <Textarea rows={6} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} invalid={!!errors.description} data-testid="ticket-new-description" />
            </FormField>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField label="Related record" optional error={errors.type || undefined}>
                <Select
                  name="relatedType"
                  value={relatedType}
                  onValueChange={setRelatedType}
                  options={[{ value: "none", label: "None" }, ...TICKET_RELATED_TYPE_VALUES.map((t) => ({ value: t, label: humanise(t) }))]}
                  data-testid="ticket-new-related-type"
                />
              </FormField>
              {relatedType !== "none" ? (
                <FormField label="Record ID" required error={errors["related.id"] || errors.id || undefined}>
                  <Input
                    value={relatedId}
                    maxLength={20}
                    placeholder={relatedType === "order" ? "ORD-24018" : relatedType === "shipment" ? "SHP-7741" : relatedType === "rfq" ? "RFQ-1042" : "INQ-3301"}
                    spellCheck={false}
                    onChange={(e) => setRelatedId(e.target.value)}
                    invalid={!!(errors["related.id"] || errors.id)}
                    data-testid="ticket-new-related-id"
                  />
                </FormField>
              ) : null}
              <FormField label="Assign to" optional error={errors.assigneeId || undefined}>
                <Select
                  name="assigneeId"
                  value={assignee}
                  onValueChange={setAssignee}
                  options={[
                    { value: "none", label: agents.res.state === "loading" ? "Loading agents…" : "Leave unassigned" },
                    ...(agents.res.state === "ready" ? agents.res.data.map((a) => ({ value: a.id, label: `${a.name} (${a.open} open)` })) : []),
                  ]}
                  data-testid="ticket-new-assignee"
                />
              </FormField>
            </div>
            <div className="flex flex-col gap-1">
              <TicketAttachments workspaceKey={null} onChange={setItems} resetKey={0} label="ticket attachments" />
              {errors.attachments || errors.attachmentUploadIds ? (
                <p role="alert" className="t-small text-error-strong">
                  {errors.attachments || errors.attachmentUploadIds}
                </p>
              ) : null}
            </div>
          </div>
          <FormError failure={failure} testId="ticket-new-error" next={NEXT} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => requestLeave(() => router.push("/support/tickets"))}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={busy} data-testid="ticket-new-submit">
              Create Ticket
            </Button>
          </div>
        </form>
      </Card>
      <UnsavedChangesDialog {...dialogProps} formName="New Ticket" />
    </div>
  );
}

/** Find an active user by name or e-mail (TKT-14 `types=user`). */
function RequesterPicker({
  value,
  onChange,
  error,
}: {
  value: User | null;
  onChange: (u: User | null) => void;
  error?: string | undefined;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<LookupItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const search = async () => {
    const v = q.trim();
    if (v.length < 2) {
      setHint("Type at least 2 characters of the name or e-mail.");
      return;
    }
    setHint(null);
    setBusy(true);
    setFailure(null);
    const r = await lookup(v, ["user"]);
    setBusy(false);
    if (!r.ok) {
      setFailure(r);
      setResults(null);
      return;
    }
    setResults(r.data.groups.find((g) => g.type === "user")?.items ?? []);
  };

  if (value)
    return (
      <div className="flex flex-col gap-1" data-testid="ticket-new-requester-chosen">
        <span className="t-body-strong text-ink">Requester</span>
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-line p-3">
          <span className="flex min-w-0 flex-col">
            <span className="t-body break-words text-ink">{value.name}</span>
            {value.email ? <span className="t-small break-words text-ink-muted">{value.email}</span> : null}
          </span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} data-testid="ticket-new-requester-change">
            <X aria-hidden="true" size={14} />
            Change
          </Button>
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <FormField label="Requester" required hint={hint ?? "Search by name or e-mail."} error={error} className="min-w-0 flex-1 basis-64">
          <Input
            type="search"
            value={q}
            maxLength={100}
            invalid={!!error}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void search();
              }
            }}
            data-testid="ticket-new-requester-search"
          />
        </FormField>
        <Button type="button" variant="secondary" loading={busy} onClick={() => void search()} data-testid="ticket-new-requester-find">
          <Search aria-hidden="true" size={16} />
          Find
        </Button>
      </div>
      {failure ? (
        <p role="alert" className="t-small text-error-strong">
          {describeFailure(failure, "load")}
        </p>
      ) : null}
      {results ? (
        results.length === 0 ? (
          <p className="t-small text-ink-muted" role="status" data-testid="ticket-new-requester-empty">
            No users match. Check the spelling or search by e-mail.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Matching users" data-testid="ticket-new-requester-results">
            {results.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full flex-col items-start rounded-md border border-line px-3 py-2 text-left hover:bg-surface-raised focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                  onClick={() => onChange({ id: u.id, name: u.label, email: u.sublabel ?? null })}
                  disabled={u.status !== null && u.status !== undefined && u.status !== "active"}
                >
                  <span className="t-body text-ink">{u.label}</span>
                  <span className="t-small text-ink-muted">
                    {u.sublabel}
                    {u.status && u.status !== "active" ? ` · ${humanise(u.status)} (can't be a requester)` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      <p className="t-small text-ink-muted">
        Looking for a company or an order instead? Use{" "}
        <Link href="/support/search" className="underline underline-offset-2">
          Customer lookup
        </Link>
        .
      </p>
    </div>
  );
}
