"use client";
// WF-061 Supplier Management: filters (verification level, account status, open risk flags), search by name or
// SUP- ID, the directory table (ASUP-01) and a detail drawer (ASUP-02) with suspend / reactivate (ASUP-03/04, Super
// Admin and Verification) and a link to the verification case (WF-062). Export CSV (ASUP-09) is behind
// FF_EXTRA_EXPORTS and Super Admin (BR-ADM-11, B-53).
import Link from "next/link";
import { focusAfter } from "@/lib/focus-after";
import { useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  CursorPagination,
  DataTable,
  Drawer,
  EmptyState,
  FormField,
  Input,
  RecordId,
  Select,
  StatusBadge,
  VerificationBadge,
  useToast,
  type Column,
} from "@tenzen/ui";
import {
  getSupplier,
  listSuppliers,
  reactivateSupplier,
  suppliersExportUrl,
  suspendSupplier,
  type AdminSupplier,
  type SupplierListQuery,
  type VerificationLevel,
} from "../common/api";
import {
  DetailSkeleton,
  ListSkeleton,
  LoadFailure,
  PageHeader,
  ReasonDialog,
  SEVERITY,
  SupplierStatusBadge,
  rolesText,
  useResource,
} from "../common/ui";

const LEVELS = [
  { value: "any", label: "Any level" },
  { value: "unverified", label: "Unverified" },
  { value: "verified", label: "Verified" },
  { value: "verified_exporter", label: "Verified Exporter (ERC)" },
  { value: "audited", label: "Audited Factory" },
];
const STATUSES = [
  { value: "any", label: "Any status" },
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending Review" },
  { value: "suspended", label: "Suspended" },
];
const SORTS = [
  { value: "created_desc", label: "Newest first" },
  { value: "name_asc", label: "Name A–Z" },
  { value: "response_rate_desc", label: "Response rate" },
];

interface Filters {
  level: string;
  status: string;
  flagged: boolean;
}
const NO_FILTERS: Filters = { level: "any", status: "any", flagged: false };

export function SuppliersScreen({
  canExport,
  canOpenCase,
  initialQ,
}: {
  canExport: boolean;
  canOpenCase: boolean;
  initialQ: string | undefined;
}) {
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [applied, setApplied] = useState<Filters>(NO_FILTERS);
  const [draftQ, setDraftQ] = useState(initialQ ?? "");
  const [q, setQ] = useState(initialQ ?? "");
  const [sort, setSort] = useState<NonNullable<SupplierListQuery["sort"]>>("created_desc");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [openId, setOpenId] = useState<string | null>(null);

  const query: SupplierListQuery = {
    verificationLevel: applied.level === "any" ? undefined : (applied.level as VerificationLevel),
    status: applied.status === "any" ? undefined : applied.status,
    flagged: applied.flagged ? true : undefined,
    q: q || undefined,
  };
  const { res, reload } = useResource(
    () => listSuppliers({ ...query, sort, cursor }),
    [applied.level, applied.status, applied.flagged, q, sort, cursor],
  );
  const filtered = q !== "" || applied.level !== "any" || applied.status !== "any" || applied.flagged;
  const clear = () => {
    setDraft(NO_FILTERS);
    setApplied(NO_FILTERS);
    setDraftQ("");
    setQ("");
    setCursors([undefined]);
  };

  const columns = useMemo<Column<AdminSupplier>[]>(
    () => [
      {
        id: "supplier",
        header: "Supplier",
        hideable: false,
        mobile: "title",
        cell: (s) => (
          <span className="flex min-w-0 flex-col @2xl:min-w-44">
            <span className="t-body-strong text-ink [overflow-wrap:anywhere]">{s.brandName ?? s.legalName}</span>
            <RecordId id={s.id} className="text-ink-muted" />
          </span>
        ),
      },
      {
        id: "location",
        header: "Location",
        mobile: "field",
        cell: (s) =>
          s.district || s.division ? (
            <span className="flex flex-col">
              <span>{s.district ?? s.division}</span>
              {s.district && s.division && s.division !== s.district ? (
                <span className="t-small text-ink-muted">{s.division}</span>
              ) : null}
            </span>
          ) : (
            "—"
          ),
      },
      {
        id: "level",
        header: "Level",
        mobile: "field",
        cell: (s) =>
          s.verificationLevel === "unverified" ? (
            <Badge tone="neutral">Unverified</Badge>
          ) : (
            <VerificationBadge level={s.verificationLevel} />
          ),
      },
      {
        id: "products",
        header: "Products",
        align: "right",
        mobile: "field",
        cell: (s) => <span className="whitespace-nowrap">{`${s.products.approved} / ${s.products.total}`}</span>,
      },
      {
        id: "response",
        header: "Response rate",
        align: "right",
        cell: (s) => (s.responseRate === null ? "—" : `${Math.round(s.responseRate)}%`),
      },
      {
        // Status and open risk flags share a column so every WF-061 column fits at 1280 (UX-3).
        id: "status",
        header: "Status / Risk",
        mobile: "status",
        cell: (s) => (
          <span className="flex flex-col items-start gap-1" data-testid="supplier-status">
            <SupplierStatusBadge status={s.status} />
            {s.riskFlags.length ? (
              <Badge tone="error" data-testid="supplier-risk-flags">
                {s.riskFlags.length} {s.riskFlags.length === 1 ? "risk flag" : "risk flags"}
              </Badge>
            ) : null}
          </span>
        ),
      },
    ],
    [],
  );

  const resetPage = () => setCursors([undefined]);

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="admin-suppliers">
      <PageHeader
        title="Supplier Management"
        subtitle="Bangladeshi suppliers, their verification level and account status."
        actions={
          canExport ? (
            <Button asChild variant="outline" iconLeft={<Download aria-hidden="true" size={16} />}>
              <a
                href={suppliersExportUrl({ ...query })}
                download
                data-testid="export-suppliers"
              >
                Export CSV
              </a>
            </Button>
          ) : null
        }
      />
      {/* Layout follows the console content width (main is an @container, UX-21): the filter rail sits beside the
          table only from 1152 px of content (@6xl, wider than the 1120 px a 1440 viewport leaves); below that it is a
          bar above the table, so the table keeps the full content width at 1280 (UX-3) and 1440 (UX-34). */}
      <div className="grid gap-6 @6xl:grid-cols-[260px_minmax(0,1fr)]">
        <form
          aria-label="Supplier filters"
          className="grid h-fit gap-4 rounded-lg border border-line bg-surface p-4 @2xl:grid-cols-2 @2xl:items-end @3xl:grid-cols-4 @6xl:grid-cols-1 @6xl:items-stretch"
          data-testid="supplier-filters"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(draft);
            resetPage();
          }}
        >
          <h2 className="t-h3 text-ink @2xl:col-span-2 @3xl:col-span-4 @6xl:col-span-1">Filters</h2>
          <FormField label="Verification level">
            <Select options={LEVELS} value={draft.level} onValueChange={(v) => setDraft({ ...draft, level: v })} />
          </FormField>
          <FormField label="Account status">
            <Select options={STATUSES} value={draft.status} onValueChange={(v) => setDraft({ ...draft, status: v })} />
          </FormField>
          <Checkbox
            className="@2xl:pb-2.5 @6xl:pb-0"
            label="Open risk flags only"
            checked={draft.flagged}
            onCheckedChange={(c) => setDraft({ ...draft, flagged: c === true })}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" data-testid="apply-filters">
              Apply Filters
            </Button>
            {filtered ? (
              <Button type="button" variant="ghost" onClick={clear}>
                Clear
              </Button>
            ) : null}
          </div>
        </form>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-end">
            <form
              role="search"
              aria-label="Search suppliers"
              className="flex min-w-0 flex-1 items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQ(draftQ.trim());
                resetPage();
              }}
            >
              <FormField label="Search" className="min-w-0 flex-1">
                <Input
                  type="search"
                  value={draftQ}
                  onChange={(e) => setDraftQ(e.target.value)}
                  placeholder="Search supplier name or SUP ID"
                  prefix={<Search aria-hidden="true" size={16} />}
                  data-testid="suppliers-search"
                />
              </FormField>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>
            <FormField label="Sort by" className="@2xl:w-52">
              <Select
                options={SORTS}
                value={sort}
                onValueChange={(v) => {
                  setSort(v as typeof sort);
                  resetPage();
                }}
              />
            </FormField>
          </div>

          {res.state === "loading" ? (
            <ListSkeleton label="Loading suppliers" columns={7} />
          ) : res.state === "error" ? (
            <LoadFailure
              failure={res.failure}
              onRetry={() => void reload()}
              resource="the supplier directory"
              next="/admin/suppliers"
            />
          ) : (
            <>
              <DataTable
                tableFrom="3xl"
                label="Suppliers"
                columns={columns}
                rows={res.data.items}
                getRowId={(s) => s.id}
                getRowLabel={(s) => s.brandName ?? s.legalName}
                columnToggle={false}
                maxHeightClass="max-h-none"
                // The Open column stays in view if the table ever scrolls sideways.
                className="[&_tr>*:last-child]:sticky [&_tr>*:last-child]:right-0 [&_tr>td:last-child]:bg-surface [&_tr>th:last-child]:bg-slate-teal-25"
                rowActions={(s) => (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setOpenId(s.id)}
                    aria-label={`Open ${s.brandName ?? s.legalName}`}
                    data-testid="supplier-open"
                  >
                    Open
                  </Button>
                )}
                empty={
                  filtered ? (
                    <EmptyState
                      title="No suppliers match these filters"
                      description="Try another level or status, or clear the filters."
                      action={
                        <Button variant="outline" onClick={clear} data-testid="clear-filters">
                          Clear Filters
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyState
                      title="No suppliers yet"
                      description="Suppliers appear here as soon as they start registration."
                    />
                  )
                }
              />
              {cursors.length > 1 || res.data.nextCursor ? (
                <CursorPagination
                  hasPrev={cursors.length > 1}
                  hasNext={!!res.data.nextCursor}
                  onPrev={() => setCursors((c) => c.slice(0, -1))}
                  onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
                  summary={`Page ${cursors.length}`}
                />
              ) : null}
            </>
          )}
        </div>
      </div>
      <SupplierDrawer
        supplierId={openId}
        canOpenCase={canOpenCase}
        onClose={() => setOpenId(null)}
        onChanged={() => void reload({ quiet: true })}
      />
    </div>
  );
}

function SupplierDrawer({
  supplierId,
  canOpenCase,
  onClose,
  onChanged,
}: {
  supplierId: string | null;
  canOpenCase: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Drawer
      open={supplierId !== null}
      onOpenChange={(o) => !o && onClose()}
      title={supplierId ? `Supplier ${supplierId}` : "Supplier"}
      width="lg"
    >
      {supplierId ? (
        <SupplierDetail id={supplierId} canOpenCase={canOpenCase} onChanged={onChanged} />
      ) : null}
    </Drawer>
  );
}

function SupplierDetail({
  id,
  canOpenCase,
  onChanged,
}: {
  id: string;
  canOpenCase: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { res, reload } = useResource(() => getSupplier(id), [id]);
  const [dialog, setDialog] = useState<"suspend" | "reactivate" | null>(null);
  if (res.state === "loading") return <DetailSkeleton label="Loading supplier" />;
  if (res.state === "error") {
    return (
      <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="this supplier" next="/admin/suppliers" />
    );
  }
  const d = res.data;
  const name = d.company.brandName ?? d.company.legalName;
  return (
    <div className="flex flex-col gap-6" data-testid="supplier-detail">
      <div className="flex flex-wrap items-center gap-2">
        <span className="t-h3 text-ink">{name}</span>
        <SupplierStatusBadge status={d.company.status} />
      </div>
      <dl className="grid gap-3 md:grid-cols-2">
        <div>
          <dt className="t-small text-ink-muted">Legal name</dt>
          <dd className="t-body">{d.company.legalName}</dd>
        </div>
        <div>
          <dt className="t-small text-ink-muted">Owner</dt>
          <dd className="t-body">
            {d.owner ? (
              <Link className="text-brand-orange-ink underline underline-offset-2" href={`/admin/users/${d.owner.id}`}>
                {d.owner.name}
              </Link>
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt className="t-small text-ink-muted">Verification case</dt>
          <dd className="t-body flex flex-wrap items-center gap-2">
            <StatusBadge domain="verification" status={d.verificationCase.status} />
            {d.verificationCase.id && canOpenCase ? (
              <Link
                className="text-brand-orange-ink underline underline-offset-2"
                href={`/admin/verification/${d.verificationCase.id}`}
                data-testid="open-case"
              >
                Open case
              </Link>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="t-small text-ink-muted">Team</dt>
          <dd className="t-body">
            {d.team.length} {d.team.length === 1 ? "member" : "members"}
            {d.team.length ? ` (${rolesText([...new Set(d.team.map((t) => t.role))])})` : ""}
          </dd>
        </div>
      </dl>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(
          [
            ["Approved products", `${d.counts.productsApproved} / ${d.counts.productsTotal}`],
            ["Orders", d.counts.orders],
            ["Inquiries (30d)", d.counts.inquiries30d],
            ["Quotations", d.counts.rfqQuotes],
          ] as const
        ).map(([label, v]) => (
          <li key={label} className="rounded-md border border-line p-3">
            <p className="t-small text-ink-muted">{label}</p>
            <p className="t-h3 text-ink">{v}</p>
          </li>
        ))}
      </ul>
      <section aria-labelledby="risk-h">
        <h3 id="risk-h" className="t-body-strong mb-2 text-ink">
          Open risk flags
        </h3>
        {d.riskFlags.length === 0 ? (
          <p className="t-body text-ink-muted">No open risk flags.</p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="risk-flags">
            {d.riskFlags.map((f, i) => (
              <li key={String(f.id ?? i)} className="flex flex-wrap items-center gap-2">
                {f.severity ? (
                  <Badge tone={SEVERITY[f.severity]?.tone ?? "neutral"}>{SEVERITY[f.severity]?.label ?? f.severity}</Badge>
                ) : null}
                <span className="t-body">{String(f.label ?? "Flag")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {d.allowedActions.includes("suspend") || d.allowedActions.includes("reactivate") ? (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {d.allowedActions.includes("suspend") ? (
            <Button variant="danger" onClick={() => setDialog("suspend")} data-testid="supplier-suspend">
              Suspend Supplier
            </Button>
          ) : null}
          {d.allowedActions.includes("reactivate") ? (
            <Button variant="primary" onClick={() => setDialog("reactivate")} data-testid="supplier-reactivate">
              Reactivate Supplier
            </Button>
          ) : null}
        </div>
      ) : null}
      <ReasonDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog === "suspend" ? `Suspend ${name}?` : `Reactivate ${name}?`}
        description={
          dialog === "suspend"
            ? "Their products leave the marketplace and every team member is told why. Active orders continue."
            : "Their approved products return to the marketplace and the team is told."
        }
        confirmLabel={dialog === "suspend" ? "Suspend Supplier" : "Reactivate Supplier"}
        tone={dialog === "suspend" ? "danger" : "default"}
        {...(dialog === "suspend" ? { requireTyped: d.company.id } : {})}
        reasonHint="Sent to the supplier's team and recorded in the audit log."
        testId="supplier-action-dialog"
        onConfirm={async (reason) => {
          const r = dialog === "suspend" ? await suspendSupplier(id, reason) : await reactivateSupplier(id, reason);
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: dialog === "suspend" ? `${name} suspended` : `${name} reactivated` });
          // A11Y-04: Suspend and Reactivate swap, so focus the action that replaced the dialog's trigger.
          focusAfter(() =>
            document.querySelector<HTMLElement>('[data-testid="supplier-reactivate"],[data-testid="supplier-suspend"]'),
          );
          void reload({ quiet: true });
          onChanged();
          return null;
        }}
      />
    </div>
  );
}
