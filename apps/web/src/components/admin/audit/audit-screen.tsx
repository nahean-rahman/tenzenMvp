"use client";
// WF-074 Audit Logs `/admin/audit` (06 §13; F-ADM-31; AUD-01…03; M5 scope §9 D11). Search by actor, action, entity type
// / ID and date range; a row opens its detail (AUD-02) with the JSON diff; "Entity timeline" is the entity filter;
// impersonation start / end rows show with the view-as marker. Verification and Moderator see their own area only
// (the API returns no rows outside it). Finance amounts inside before / after arrive masked for roles without
// `admin.finance.amounts.view` and show as "Hidden". Export (AUD-03) is Super Admin only and needs a date range of at
// most 366 days. Scope ruling: no "Retained 7 years" promise (B-34); the log is append-only.
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Download, Eye, Filter, History, Search, X } from "lucide-react";
import {
  Badge,
  Button,
  Chip,
  CursorPagination,
  DataTable,
  DatePicker,
  Drawer,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  JsonDiff,
  Select,
  useToast,
  type Column,
} from "@tenzen/ui";
import { deferFocus } from "@tenzen/ui/focus";
import { DetailSkeleton, ListSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { describeFailure, listUsers, type AdminUser, type ApiFailure } from "@/components/admin/common/api";
import { actionLabel, actorRoleLabel, dateTimeSeconds, entityTypeLabel } from "@/components/admin/dashboard/format";
import {
  exportAuditLogs,
  getAuditLog,
  listAuditLogs,
  type AuditFilters,
  type AuditLogDetail,
  type AuditLogEntry,
} from "./api";
import { auditMoneyText } from "./money";
import {
  AUDIT_RANGES,
  RANGE_LABEL,
  entityRefText,
  rangeBounds,
  withMaskMarkers,
  type AuditRange,
  type AuditUrlState,
} from "./filters";

/** Entity types written by the platform (06 §13 entity filter), offered as a list (UX-7). */
const ENTITY_TYPES = [
  "Order",
  "Payment",
  "Settlement",
  "Invoice",
  "Dispute",
  "Ticket",
  "Shipment",
  "Rfq",
  "Quotation",
  "Inquiry",
  "Product",
  "ProductRevision",
  "VerificationCase",
  "Document",
  "SupplierCompany",
  "BuyerCompany",
  "SupplierBankAccount",
  "User",
  "Membership",
  "Invitation",
  "ImpersonationSession",
  "Category",
  "HsCode",
  "FlagRule",
  "ModerationAppeal",
  "KbArticle",
  "SystemSetting",
  "CustomRole",
  "NotificationTemplate",
  "AuditLog",
] as const;

/** Action groups (WF-074 "All · Impersonation · Status change · Approval · Settings", as AUD-01 prefixes). */
const ACTION_PRESETS = [
  { value: "impersonation.", label: "Impersonation" },
  { value: "order.", label: "Orders" },
  { value: "payment.", label: "Payments" },
  { value: "settlement.", label: "Settlements" },
  { value: "dispute.", label: "Disputes" },
  { value: "ticket.", label: "Tickets" },
  { value: "verification.", label: "Verification" },
  { value: "product.", label: "Products" },
  { value: "system_setting.", label: "Settings" },
  { value: "custom_role.", label: "Roles" },
] as const;

/** Select has no empty value: this stands for "no filter". */
const ANY = "any";

/** Options for a filter Select: "All …", the list, and the applied value when it is not in the list (a deep link). */
function filterOptions(
  all: string,
  list: readonly { value: string; label: string }[],
  current: string | null,
  label: (v: string) => string = (v) => v,
) {
  const extra = current && !list.some((o) => o.value === current) ? [{ value: current, label: label(current) }] : [];
  return [{ value: ANY, label: all }, ...list, ...extra];
}

function toQuery(s: AuditUrlState): string {
  const p = new URLSearchParams();
  if (s.actorId) p.set("actor", s.actorId);
  if (s.actorId && s.actorName) p.set("actorName", s.actorName);
  if (s.action) p.set("action", s.action);
  if (s.entityType) p.set("type", s.entityType);
  if (s.entityId) p.set("entity", s.entityId);
  if (s.range !== "30d") p.set("range", s.range);
  if (s.range === "custom" && s.from) p.set("from", s.from);
  if (s.range === "custom" && s.to) p.set("to", s.to);
  const q = p.toString();
  return q ? `?${q}` : "";
}

export function AuditScreen({ initial, canExport }: { initial: AuditUrlState; canExport: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [applied, setApplied] = useState<AuditUrlState>(initial);
  const [draft, setDraft] = useState<AuditUrlState>(initial);
  const [formError, setFormError] = useState<string | null>(null);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const cursor = cursors[cursors.length - 1] ?? null;
  // Preset ranges are fixed when applied so paging keeps the same window.
  const [bounds, setBounds] = useState(() => rangeBounds(initial));

  const filters: AuditFilters = useMemo(
    () => ({
      actorId: applied.actorId,
      action: applied.action,
      entityType: applied.entityType,
      entityId: applied.entityId,
      from: bounds.from,
      to: bounds.to,
    }),
    [applied, bounds],
  );
  const list = useResource(() => listAuditLogs(filters, cursor), [filters, cursor]);

  const apply = useCallback(
    (next: AuditUrlState) => {
      setApplied(next);
      setDraft(next);
      setBounds(rangeBounds(next));
      setCursors([null]);
      setExportError(null);
      router.replace(`${pathname}${toQuery(next)}`, { scroll: false });
    },
    [pathname, router],
  );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.range === "custom") {
      if (!draft.from || !draft.to) {
        setFormError("Choose both a start and an end date for a custom range.");
        return;
      }
      if (draft.from > draft.to) {
        setFormError("The end date must not be before the start date.");
        return;
      }
    }
    setFormError(null);
    apply({
      ...draft,
      action: draft.action?.trim() || null,
      entityType: draft.entityType?.trim() || null,
      entityId: draft.entityId?.trim() || null,
    });
  };

  const clearAll = () =>
    apply({ actorId: null, actorName: null, action: null, entityType: null, entityId: null, range: "30d", from: null, to: null });

  const showTimeline = (entityType: string, entityId: string) => {
    setOpenId(null);
    apply({ ...applied, actorId: null, actorName: null, action: null, entityType, entityId, range: "all", from: null, to: null });
  };
  const filterActor = (id: string, name: string) => {
    setOpenId(null);
    // "All actions by …" means every action of this actor: drop the entity and action filters (T5-28).
    apply({ ...applied, actorId: id, actorName: name, action: null, entityType: null, entityId: null });
  };

  const onExport = async () => {
    setExportError(null);
    if (!bounds.from || !bounds.to) {
      setExportError("Choose a date range of at most 366 days to export (not All time).");
      return;
    }
    setExporting(true);
    const r = await exportAuditLogs({ ...filters, from: bounds.from, to: bounds.to });
    setExporting(false);
    if (r.ok) toast.toast({ tone: "success", title: "Export ready", description: `${r.data.fileName} downloaded. The export is recorded in the audit log.` });
    else setExportError(describeFailure(r));
  };

  const chips: { key: string; label: string; clear: Partial<AuditUrlState> }[] = [];
  if (applied.actorId) chips.push({ key: "actor", label: `Actor: ${applied.actorName ?? "selected user"}`, clear: { actorId: null, actorName: null } });
  if (applied.action) {
    const preset = ACTION_PRESETS.find((p) => p.value === applied.action);
    chips.push({ key: "action", label: `Action: ${preset ? preset.label : actionLabel(applied.action)}`, clear: { action: null } });
  }
  if (applied.entityType) chips.push({ key: "type", label: `Entity: ${entityTypeLabel(applied.entityType)}`, clear: { entityType: null } });
  if (applied.entityId) chips.push({ key: "entity", label: `ID: ${applied.entityId}`, clear: { entityId: null } });

  const columns: Column<AuditLogEntry>[] = [
    {
      id: "at",
      header: "Time",
      mobile: "field",
      cell: (r) => (
        <time dateTime={r.at} className="t-mono-caps whitespace-nowrap text-ink">
          {dateTimeSeconds(r.at)}
        </time>
      ),
    },
    {
      id: "actor",
      header: "Actor",
      hideable: false,
      mobile: "title",
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold text-ink [overflow-wrap:anywhere]">{r.actor.name}</span>
          <span className="t-small text-ink-muted">{actorRoleLabel(r.actor.role)}</span>
          {r.impersonator ? (
            <span className="t-small text-ink-muted [overflow-wrap:anywhere]" data-testid="audit-impersonator">
              Viewed as by {r.impersonator.name}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "action",
      header: "Action",
      mobile: "status",
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-ink">{actionLabel(r.action)}</span>
          {r.action.startsWith("impersonation.") || r.impersonator ? <Badge tone="warning">View-as</Badge> : null}
        </span>
      ),
    },
    {
      id: "entity",
      header: "Object",
      mobile: "field",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-ink">{entityTypeLabel(r.entityType)}</span>
          <span className="t-mono-caps text-ink-muted [overflow-wrap:anywhere]">{entityRefText(r)}</span>
        </span>
      ),
    },
    {
      id: "ip",
      header: "IP",
      mobile: "field",
      cell: (r) => <span className="t-mono-caps text-ink-muted">{r.ip ?? "—"}</span>,
    },
  ];

  const res = list.res;
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="audit-logs">
      <PageHeader
        title="Audit Logs"
        subtitle="Append-only record of staff, user and system actions."
        actions={
          canExport ? (
            <Button
              variant="secondary"
              onClick={() => void onExport()}
              loading={exporting}
              data-testid="audit-export"
            >
              <Download aria-hidden="true" size={16} /> Export CSV
            </Button>
          ) : null
        }
      />
      {exportError ? (
        <div data-testid="audit-export-error">
          <InlineAlert tone="error" title="We couldn't export the audit log" onDismiss={() => setExportError(null)}>
            {exportError}
          </InlineAlert>
        </div>
      ) : null}

      <form
        onSubmit={onSubmit}
        noValidate
        aria-label="Search the audit log"
        className="grid gap-3 rounded-lg border border-line bg-surface-raised p-4 md:grid-cols-2 lg:grid-cols-4"
        data-testid="audit-filters"
      >
        <ActorPicker
          value={draft.actorId ? { id: draft.actorId, name: draft.actorName ?? "Selected user" } : null}
          onChange={(u) => setDraft((d) => ({ ...d, actorId: u?.id ?? null, actorName: u?.name ?? null }))}
        />
        <div className="min-w-0" data-testid="audit-filter-action">
          <FormField label="Action">
            <Select
              options={filterOptions("All actions", ACTION_PRESETS, draft.action, actionLabel)}
              value={draft.action ?? ANY}
              onValueChange={(v) => setDraft((d) => ({ ...d, action: v === ANY ? null : v }))}
            />
          </FormField>
        </div>
        <div className="min-w-0" data-testid="audit-filter-type">
          <FormField label="Entity type">
            <Select
              options={filterOptions(
                "All entity types",
                ENTITY_TYPES.map((t) => ({ value: t, label: entityTypeLabel(t) })),
                draft.entityType,
                entityTypeLabel,
              )}
              value={draft.entityType ?? ANY}
              onValueChange={(v) => setDraft((d) => ({ ...d, entityType: v === ANY ? null : v }))}
            />
          </FormField>
        </div>
        <FormField label="Entity ID" hint="Public ID (ORD-24009) or internal ID">
          <Input
            value={draft.entityId ?? ""}
            onChange={(e) => setDraft((d) => ({ ...d, entityId: e.target.value }))}
            maxLength={60}
            data-testid="audit-filter-entity"
          />
        </FormField>
        <FormField label="Date range">
          <Select
            options={AUDIT_RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))}
            value={draft.range}
            onValueChange={(v) => setDraft((d) => ({ ...d, range: v as AuditRange }))}
            aria-label="Date range"
          />
        </FormField>
        {draft.range === "custom" ? (
          <>
            <FormField label="From">
              <DatePicker value={draft.from ?? ""} onValueChange={(v) => setDraft((d) => ({ ...d, from: v || null }))} />
            </FormField>
            <FormField label="To">
              <DatePicker value={draft.to ?? ""} onValueChange={(v) => setDraft((d) => ({ ...d, to: v || null }))} />
            </FormField>
          </>
        ) : null}
        <div className="flex flex-wrap items-end gap-2 md:col-span-2 lg:col-span-4">
          <Button type="submit" variant="secondary" data-testid="audit-apply">
            <Filter aria-hidden="true" size={16} /> Apply Filters
          </Button>
          <Button type="button" variant="ghost" onClick={clearAll} data-testid="audit-clear">
            Clear Filters
          </Button>
          {formError ? (
            <p role="alert" className="t-small w-full text-error-strong" data-testid="audit-filter-error">
              {formError}
            </p>
          ) : null}
        </div>
      </form>

      {chips.length ? (
        <ul aria-label="Active filters" className="m-0 flex list-none flex-wrap gap-2 p-0" data-testid="audit-chips">
          {chips.map((c) => (
            <li key={c.key}>
              <Chip onRemove={() => apply({ ...applied, ...c.clear })} removeLabel={`Remove filter ${c.label}`}>
                {c.label}
              </Chip>
            </li>
          ))}
        </ul>
      ) : null}

      {applied.entityType && applied.entityId ? (
        <p className="t-body flex items-center gap-2 text-ink" data-testid="audit-timeline-heading">
          <History aria-hidden="true" size={16} />
          Activity timeline for {entityTypeLabel(applied.entityType)} {applied.entityId}
        </p>
      ) : null}

      {res.state === "loading" ? (
        <ListSkeleton label="Loading the audit log" columns={5} />
      ) : res.state === "error" ? (
        res.failure.status === 422 ? (
          <InlineAlert tone="error" title="Check the filters">
            {describeFailure(res.failure)}
          </InlineAlert>
        ) : (
          <LoadFailure failure={res.failure} onRetry={() => void list.reload()} resource="the audit log" next={`${pathname}${toQuery(applied)}`} />
        )
      ) : (
        <div className="flex flex-col gap-3">
          <DataTable
            label="Audit log entries"
            columns={columns}
            rows={res.data.items}
            getRowId={(r) => r.id}
            getRowLabel={(r) => `${actionLabel(r.action)} by ${r.actor.name}`}
            tableFrom="3xl"
            columnToggle={false}
            rowActions={(r) => (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setOpenId(r.id)}
                aria-label={`View details: ${actionLabel(r.action)} by ${r.actor.name}`}
                data-testid="audit-row-open"
              >
                <Eye aria-hidden="true" size={14} /> Details
              </Button>
            )}
            empty={
              <EmptyState
                headingLevel={2}
                title={chips.length || applied.range !== "all" ? "No entries match these filters" : "No audit entries yet"}
                description={
                  chips.length || applied.range !== "all"
                    ? "Try a wider date range or remove a filter. Entries outside your area are not shown."
                    : "Staff, user and system actions appear here as they happen."
                }
                {...(chips.length
                  ? {
                      action: (
                        <Button variant="secondary" onClick={clearAll}>
                          Clear Filters
                        </Button>
                      ),
                    }
                  : {})}
              />
            }
          />
          <CursorPagination
            hasPrev={cursors.length > 1}
            hasNext={Boolean(res.data.nextCursor)}
            onPrev={() => setCursors((c) => (c.length > 1 ? c.slice(0, -1) : c))}
            onNext={() => {
              const n = res.data.nextCursor;
              if (n) setCursors((c) => [...c, n]);
            }}
            summary={`Page ${cursors.length}`}
          />
        </div>
      )}

      <AuditDetailDrawer
        id={openId}
        onClose={() => setOpenId(null)}
        onTimeline={showTimeline}
        onActor={filterActor}
        next={`${pathname}${toQuery(applied)}`}
      />
    </div>
  );
}

function AuditDetailDrawer({
  id,
  onClose,
  onTimeline,
  onActor,
  next,
}: {
  id: string | null;
  onClose: () => void;
  onTimeline: (entityType: string, entityId: string) => void;
  onActor: (id: string, name: string) => void;
  next: string;
}) {
  return (
    <Drawer
      open={id !== null}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title="Audit entry"
      width="lg"
    >
      {id ? <AuditDetailBody id={id} onTimeline={onTimeline} onActor={onActor} next={next} /> : null}
    </Drawer>
  );
}

function AuditDetailBody({
  id,
  onTimeline,
  onActor,
  next,
}: {
  id: string;
  onTimeline: (entityType: string, entityId: string) => void;
  onActor: (id: string, name: string) => void;
  next: string;
}) {
  const detail = useResource(() => getAuditLog(id), [id]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ready = detail.res.state === "ready";
  useEffect(() => {
    if (ready) headingRef.current?.focus();
  }, [ready]);
  const res = detail.res;
  if (res.state === "loading") return <DetailSkeleton label="Loading the audit entry" />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void detail.reload()}
        resource="this audit entry"
        next={next}
      />
    );
  }
  const d: AuditLogDetail = res.data;
  const entityRef = d.entityPublicId ?? d.entityId;
  const meta: { label: string; value: ReactNode; testId?: string }[] = [
    { label: "When", value: <time dateTime={d.at}>{dateTimeSeconds(d.at)}</time> },
    { label: "Actor", value: `${d.actor.name} (${actorRoleLabel(d.actor.role)})` },
    ...(d.impersonator
      ? [{ label: "Viewed as by", value: `${d.impersonator.name} (read-only view-as session)`, testId: "audit-detail-impersonator" }]
      : []),
    { label: "Object", value: `${entityTypeLabel(d.entityType)} ${entityRef ?? ""}`.trim() },
    { label: "IP address", value: d.ip ?? "—" },
    { label: "Device", value: d.userAgent ?? "—" },
    ...(d.reason ? [{ label: "Reason", value: d.reason }] : []),
  ];
  const before = withMaskMarkers(d.before, "before", d.maskedFields);
  const after = withMaskMarkers(d.after, "after", d.maskedFields);
  const metadata = withMaskMarkers(d.metadata, "metadata", d.maskedFields);
  return (
    <div className="flex flex-col gap-5" data-testid="audit-detail">
      <h3 ref={headingRef} tabIndex={-1} className="t-h3 text-ink outline-none">
        {actionLabel(d.action)}
        <span className="t-mono-caps mt-1 block font-normal text-ink-muted">{d.action}</span>
      </h3>
      <dl className="m-0 grid gap-x-4 gap-y-2 md:grid-cols-[max-content_minmax(0,1fr)]">
        {meta.map((m) => (
          <div key={m.label} className="contents" data-testid={m.testId}>
            <dt className="t-small font-semibold text-ink-muted">{m.label}</dt>
            <dd className="t-body m-0 text-ink [overflow-wrap:anywhere]">{m.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        {entityRef ? (
          <Button variant="secondary" size="sm" onClick={() => onTimeline(d.entityType, entityRef)} data-testid="audit-entity-timeline">
            <History aria-hidden="true" size={14} /> Entity Timeline
          </Button>
        ) : null}
        {d.actor.id ? (
          <Button variant="ghost" size="sm" onClick={() => onActor(d.actor.id as string, d.actor.name)} data-testid="audit-filter-by-actor">
            <Filter aria-hidden="true" size={14} /> All Actions by {d.actor.name}
          </Button>
        ) : null}
      </div>
      {d.masked ? (
        <div data-testid="audit-detail-masked">
          <InlineAlert tone="info" title="Some amounts are hidden for your role">
            Finance amounts in this entry need the Finance amounts permission.
          </InlineAlert>
        </div>
      ) : null}
      {before || after ? (
        <JsonDiff
          before={before}
          after={after}
          label={`Changes in ${entityRef ?? entityTypeLabel(d.entityType)}`}
          formatValue={(path, v, side) => auditMoneyText(side === "before" ? before : after, path, v)}
        />
      ) : (
        <p className="t-small text-ink-muted">This entry records an action without a before / after change.</p>
      )}
      {metadata ? (
        <details className="rounded-md border border-line p-3">
          <summary className="t-body-strong cursor-pointer text-ink">Context</summary>
          <JsonDiff before={metadata} after={metadata} label="Entry context" defaultShowUnchanged rawPaths className="mt-3" />
        </details>
      ) : null}
    </div>
  );
}

/**
 * UX-7: the direct actor filter. Finds staff, buyer and supplier users by name or e-mail (AUSR-01, every audit role
 * holds `admin.users.view`) and sets the actor for the next Apply Filters. System rows have no actor to filter by.
 */
function ActorPicker({
  value,
  onChange,
}: {
  value: { id: string; name: string } | null;
  onChange: (u: { id: string; name: string } | null) => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<AdminUser[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  // A11Y-M6-03: the "at least 2 characters" message is the field's error (aria-invalid, role=alert), not the hint.
  const [tooShort, setTooShort] = useState(false);
  // A11Y-M6-02: one polite live region that stays mounted across both states announces results and the choice.
  const [announce, setAnnounce] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);

  const search = async () => {
    const v = q.trim();
    if (v.length < 2) {
      setTooShort(true);
      return;
    }
    setTooShort(false);
    setBusy(true);
    setFailure(null);
    setAnnounce("");
    const r = await listUsers({ q: v, limit: 8 });
    setBusy(false);
    if (!r.ok) {
      setFailure(r);
      setResults(null);
      return;
    }
    setResults(r.data.items);
    const n = r.data.items.length;
    setAnnounce(n === 0 ? "No people found" : `${n} ${n === 1 ? "person" : "people"} found`);
  };

  const choose = (u: AdminUser) => {
    onChange({ id: u.id, name: u.name });
    setAnnounce(`Actor set to ${u.name}`);
    // UX-M6-2 / A11Y-M6-01: the result list unmounts; keep focus on the picker instead of <body>.
    deferFocus(() => changeRef.current);
  };

  return (
    <div className="flex min-w-0 flex-col gap-2 md:col-span-2">
      <p role="status" aria-live="polite" className="sr-only" data-testid="audit-actor-status">
        {announce}
      </p>
      {value ? (
        <div className="flex min-w-0 flex-col gap-1" data-testid="audit-actor-chosen">
          <span className="t-body-strong text-ink">Actor</span>
          <div className="flex min-h-11 flex-wrap items-center gap-2 rounded-md border border-line px-3 py-1">
            <span className="t-body min-w-0 flex-1 break-words text-ink">{value.name}</span>
            <Button
              ref={changeRef}
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                onChange(null);
                setResults(null);
                setAnnounce("");
                deferFocus(() => searchRef.current);
              }}
              aria-label={`Change actor ${value.name}`}
              data-testid="audit-actor-change"
            >
              <X aria-hidden="true" size={14} /> Change Actor
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <FormField
              label="Actor"
              hint="Search people by name or e-mail."
              {...(tooShort ? { error: "Type at least 2 characters of the name or e-mail." } : {})}
              className="min-w-0 flex-1 basis-56"
            >
              <Input
                ref={searchRef}
                type="search"
                value={q}
                maxLength={100}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (tooShort && e.target.value.trim().length >= 2) setTooShort(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void search();
                  }
                }}
                data-testid="audit-actor-search"
              />
            </FormField>
            <Button
              type="button"
              variant="secondary"
              loading={busy}
              onClick={() => void search()}
              data-testid="audit-actor-find"
            >
              <Search aria-hidden="true" size={16} /> Find Actor
            </Button>
          </div>
          {failure ? (
            <p role="alert" className="t-small text-error-strong" data-testid="audit-actor-error">
              {describeFailure(failure)}
            </p>
          ) : null}
          {results ? (
            results.length === 0 ? (
              <p className="t-small text-ink-muted" data-testid="audit-actor-empty">
                No people match. Check the spelling or search by e-mail.
              </p>
            ) : (
              <ul
                className="m-0 flex list-none flex-col gap-1 p-0"
                aria-label="Matching people"
                data-testid="audit-actor-results"
              >
                {results.map((u) => (
                  <li key={u.id}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full flex-col items-start rounded-md border border-line px-3 py-2 text-left hover:bg-surface-raised focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      onClick={() => choose(u)}
                    >
                      <span className="t-body break-words text-ink">{u.name}</span>
                      <span className="t-small break-words text-ink-muted">{u.email}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </>
      )}
    </div>
  );
}
