"use client";
// WF-090 Automated Flagging Rules (D-09: rule-based flags, admin-editable, no scoring; rules flag for human review and
// never auto-ban). FLAG-01 list, FLAG-02 create, FLAG-03 edit / enable / disable, FLAG-04 delete. Proposed extras
// behind FF_FLAG_RULE_EXTRAS (BR-PRD-22, B-51): the "Warn sender" action and "Test on Last 30 Days" (FLAG-05).
// Rules for buyers, inquiries, RFQs and messages are saved but only run once those areas ship (B-51).
import { useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { FLAG_TARGETS, flagRuleActionsFor } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Select,
  Switch,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  type Column,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import {
  createFlagRule,
  deleteFlagRule,
  describeFailure,
  dryRunFlagRule,
  fieldErrors,
  listFlagRules,
  updateFlagRule,
  type FlagAction,
  type FlagMatchType,
  type FlagRule,
  type FlagRuleConfig,
  type FlagSeverity,
  type FlagTarget,
} from "../common/api";
import { ListSkeleton, LoadFailure, PageHeader, SEVERITY, useResource } from "../common/ui";

const TARGET_LABEL: Record<FlagTarget, string> = {
  product: "Products",
  supplier: "Suppliers",
  buyer: "Buyers",
  inquiry: "Inquiries",
  rfq: "RFQs",
  message: "Messages",
};
const RUNS_NOW = new Set<FlagTarget>(["product", "supplier"]);
const MATCH_LABEL: Record<FlagMatchType, string> = {
  keyword_any: "Contains any keyword",
  field_missing: "Required field is missing",
  numeric_range: "Number within a range",
  document_expired: "A verification document expired",
};
const ACTION_LABEL: Record<FlagAction, string> = {
  flag: "Flag for review",
  hold: "Hold for moderation",
  warn: "Warn sender",
};

/** Fields a rule may test, per target (mirrors the server's catalogues; the server validates again). */
const FIELDS: Record<"product" | "supplier", { text: string[]; presence: string[]; numeric: string[] }> = {
  product: {
    text: ["name", "description", "keywords", "materials", "packaging", "samplePolicy", "sku"],
    presence: [
      "description",
      "keywords",
      "hsCode",
      "images",
      "videoUrl",
      "documents",
      "materials",
      "certifications",
      "priceMin",
      "priceMax",
      "moq",
      "unit",
      "leadTimeDays",
      "packaging",
      "exportMarkets",
      "portOfLoading",
      "incoterms",
      "samplePolicy",
    ],
    numeric: ["priceMin", "priceMax", "moq", "leadTimeDays", "availableQty", "monthlyCapacity"],
  },
  supplier: {
    text: ["legalName", "brandName", "about", "website"],
    presence: ["brandName", "about", "website", "establishedYear", "factoryAreaSqft", "logoUrl", "certifications"],
    numeric: ["establishedYear", "factoryAreaSqft", "monthlyCapacity", "productionLines"],
  },
};
const fieldLabel = (f: string) => f.replace(/([A-Z])/g, " $1").replace(/^\w/, (c) => c.toUpperCase());

function conditionText(r: Pick<FlagRule, "matchType" | "config">): string {
  const c = r.config;
  switch (r.matchType) {
    case "keyword_any":
      return `${c.fields?.length ? c.fields.map(fieldLabel).join("/") : "Text"} contains ${(c.keywords ?? []).slice(0, 3).map((k) => `“${k}”`).join(", ")}${(c.keywords?.length ?? 0) > 3 ? ` +${c.keywords!.length - 3}` : ""}`;
    case "field_missing":
      return `Missing ${(c.fields ?? []).map(fieldLabel).join(", ")}`;
    case "numeric_range":
      return c.min !== undefined && c.max !== undefined
        ? `${fieldLabel(c.field ?? "value")} between ${c.min} and ${c.max}`
        : c.min !== undefined
          ? `${fieldLabel(c.field ?? "value")} ≥ ${c.min}`
          : `${fieldLabel(c.field ?? "value")} ≤ ${c.max ?? ""}`;
    case "document_expired":
      return "Verification document expired";
  }
}

export function FlagRulesScreen({ extrasOn, tradeHoldOn = false }: { extrasOn: boolean; tradeHoldOn?: boolean }) {
  const toast = useToast();
  const { res, reload } = useResource(() => listFlagRules({}), []);
  const [editing, setEditing] = useState<FlagRule | "new" | null>(null);
  const [deleting, setDeleting] = useState<FlagRule | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  const open = (r: FlagRule | "new") => {
    setEditing(r);
    setTimeout(() => editorRef.current?.querySelector<HTMLElement>("input, button")?.focus(), 0);
  };

  const toggle = async (r: FlagRule) => {
    setToggling(r.id);
    const u = await updateFlagRule(r.id, { enabled: !r.enabled });
    setToggling(null);
    if (!u.ok) {
      toast.toast({ tone: "error", title: `${r.name} not changed`, description: describeFailure(u) });
      return;
    }
    toast.toast({ tone: "success", title: `${r.name} ${u.data.enabled ? "enabled" : "disabled"}` });
    void reload({ quiet: true });
  };

  const columns = useMemo<Column<FlagRule>[]>(
    () => [
      {
        id: "rule",
        header: "Rule",
        hideable: false,
        mobile: "title",
        // UX-34: a minimum width for the rule, and the description clamped to 2 lines (full text on hover and in the
        // editor), so a row is not 14 lines tall at 1280.
        cell: (r) => (
          <span className="flex min-w-0 flex-col @3xl:min-w-48">
            <span className="t-body-strong">{r.name}</span>
            {r.description ? (
              <span className="t-small line-clamp-2 text-ink-muted" title={r.description} data-testid="rule-description">
                {r.description}
              </span>
            ) : null}
          </span>
        ),
      },
      { id: "target", header: "Applies To", mobile: "field", cell: (r) => TARGET_LABEL[r.target] },
      { id: "condition", header: "Condition", mobile: "field", cell: (r) => <span className="t-small">{conditionText(r)}</span> },
      {
        // The severity sits with the action it raises (UX-34: one column fewer, so the row actions fit at 1280).
        id: "action",
        header: "Action",
        mobile: "field",
        cell: (r) => (
          <span className="flex flex-col items-start gap-1 @max-3xl:items-end">
            <span>{ACTION_LABEL[r.action]}</span>
            <Badge tone={SEVERITY[r.severity]?.tone ?? "neutral"} data-testid="rule-severity">
              {SEVERITY[r.severity]?.label ?? r.severity} severity
            </Badge>
          </span>
        ),
      },
      // UX-34: off by default (the Columns menu shows it) so every column and the row actions fit at 1280.
      { id: "hits", header: "Hits (30d)", align: "right", defaultHidden: true, cell: (r) => r.hitCount30d },
      {
        id: "status",
        header: "Status",
        mobile: "status",
        cell: (r) =>
          r.enabled ? (
            <Badge tone="success" dot>
              Enabled
            </Badge>
          ) : (
            <Badge tone="neutral" dot>
              Disabled
            </Badge>
          ),
      },
    ],
    [],
  );

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="flag-rules">
      <PageHeader
        title="Automated Flagging Rules"
        subtitle="Rules flag content for human review; they never auto-ban."
        actions={
          <Button variant="primary" iconLeft={<Plus aria-hidden="true" size={16} />} onClick={() => open("new")} data-testid="rule-new">
            New Rule
          </Button>
        }
      />
      {res.state === "loading" ? (
        <ListSkeleton label="Loading flagging rules" columns={7} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="flagging rules" next="/admin/settings/verification" />
      ) : (
        <DataTable
          tableFrom="3xl"
          label="Flagging rules"
          columns={columns}
          rows={res.data.items}
          getRowId={(r) => r.id}
          getRowLabel={(r) => r.name}
          maxHeightClass="max-h-none"
          rowActions={(r) => (
            <div className="flex items-center justify-end gap-1 whitespace-nowrap" data-testid="rule-row-actions">
              <Button variant="outline" size="sm" onClick={() => open(r)} aria-label={`Edit ${r.name}`} data-testid="rule-edit">
                Edit
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={toggling === r.id}
                onClick={() => void toggle(r)}
                aria-label={`${r.enabled ? "Disable" : "Enable"} ${r.name}`}
                data-testid="rule-toggle"
              >
                {r.enabled ? "Disable" : "Enable"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDeleting(r)} aria-label={`Delete ${r.name}`}>
                Delete
              </Button>
            </div>
          )}
          empty={
            <EmptyState
              title="No flagging rules yet"
              description="Rules flag listings or suppliers for a person to review."
              action={
                <Button variant="primary" onClick={() => open("new")}>
                  Create First Rule
                </Button>
              }
            />
          }
        />
      )}
      <div ref={editorRef}>
        {editing ? (
          <RuleEditor
            key={editing === "new" ? "new" : `${editing.id}:${editing.updatedAt}`}
            rule={editing === "new" ? null : editing}
            extrasOn={extrasOn}
            tradeHoldOn={tradeHoldOn}
            onCancel={() => setEditing(null)}
            onSaved={(r, created) => {
              toast.toast({ tone: "success", title: created ? `${r.name} created` : `${r.name} saved` });
              setEditing(null);
              void reload({ quiet: true });
            }}
          />
        ) : null}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting ? `Delete the rule ${deleting.name}?` : "Delete rule?"}
        description="It stops flagging new content. Flags it already raised stay in the moderation history."
        confirmLabel="Delete Rule"
        tone="danger"
        {...(deleting ? { requireTyped: deleting.name } : {})}
        onConfirm={async () => {
          if (!deleting) return;
          const r = await deleteFlagRule(deleting.id);
          if (!r.ok) throw new Error(describeFailure(r));
          toast.toast({ tone: "success", title: `${deleting.name} deleted` });
          if (editing !== "new" && editing?.id === deleting.id) setEditing(null);
          void reload({ quiet: true });
        }}
      />
    </div>
  );
}

interface Draft {
  name: string;
  description: string;
  target: FlagTarget;
  matchType: FlagMatchType;
  keywords: string;
  fields: string[];
  field: string;
  min: string;
  max: string;
  severity: FlagSeverity;
  action: FlagAction;
  enabled: boolean;
}

const fromRule = (r: FlagRule | null): Draft => ({
  name: r?.name ?? "",
  description: r?.description ?? "",
  target: r?.target ?? "product",
  matchType: r?.matchType ?? "keyword_any",
  keywords: (r?.config.keywords ?? []).join("\n"),
  fields: r?.config.fields ?? [],
  field: r?.config.field ?? "",
  min: r?.config.min !== undefined ? String(r.config.min) : "",
  max: r?.config.max !== undefined ? String(r.config.max) : "",
  severity: r?.severity ?? "medium",
  action: r?.action ?? "flag",
  enabled: r?.enabled ?? true,
});

function configOf(d: Draft): FlagRuleConfig {
  switch (d.matchType) {
    case "keyword_any":
      return {
        keywords: d.keywords
          .split(/[\n,]/)
          .map((k) => k.trim())
          .filter(Boolean),
        ...(d.fields.length ? { fields: d.fields } : {}),
      };
    case "field_missing":
      return { fields: d.fields };
    case "numeric_range":
      return {
        field: d.field,
        ...(d.min !== "" ? { min: Number(d.min) } : {}),
        ...(d.max !== "" ? { max: Number(d.max) } : {}),
      };
    case "document_expired":
      return {};
  }
}

function RuleEditor({
  rule,
  extrasOn,
  tradeHoldOn,
  onCancel,
  onSaved,
}: {
  rule: FlagRule | null;
  extrasOn: boolean;
  /** FF_TRADE_HOLD (CTO D3, B-70): `hold` is offered for inquiry, RFQ and message rules only while it is on. */
  tradeHoldOn: boolean;
  onCancel: () => void;
  onSaved: (r: FlagRule, created: boolean) => void;
}) {
  const initial = fromRule(rule);
  const [d, setD] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [dry, setDry] = useState<{ matchCount: number; samples: { targetId: string; label: string; matchedText: string | null }[] } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  const guard = useUnsavedChangesGuard(dirty && !busy);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((cur) => ({ ...cur, [k]: v }));
    setDry(null);
  };
  const fieldsFor = d.target === "product" || d.target === "supplier" ? FIELDS[d.target] : null;
  const matchOptions = (Object.keys(MATCH_LABEL) as FlagMatchType[])
    .filter((m) => m !== "document_expired" || d.target === "supplier")
    .map((m) => ({ value: m, label: MATCH_LABEL[m] }));

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (d.name.trim().length < 2) e.name = "Give the rule a name of at least 2 characters.";
    const c = configOf(d);
    if (d.matchType === "keyword_any" && !c.keywords?.length) e.keywords = "Add at least one keyword.";
    if (d.matchType === "field_missing" && !c.fields?.length) e.fields = "Pick at least one field.";
    if (d.matchType === "numeric_range") {
      if (!c.field) e.field = "Pick a numeric field.";
      if (c.min === undefined && c.max === undefined) e.min = "Set a minimum, a maximum or both.";
      if ((d.min !== "" && Number.isNaN(Number(d.min))) || (d.max !== "" && Number.isNaN(Number(d.max)))) e.min = "Use numbers only.";
      if (c.min !== undefined && c.max !== undefined && c.min > c.max) e.max = "Maximum must be at least the minimum.";
    }
    setErrors(e);
    if (e.name) nameRef.current?.focus();
    return Object.keys(e).length === 0;
  };

  const save = async () => {
    setFormError(null);
    if (!validate()) return;
    setBusy(true);
    const config = configOf(d);
    const r = rule
      ? await updateFlagRule(rule.id, {
          name: d.name.trim(),
          description: d.description.trim() || null,
          config,
          severity: d.severity,
          action: d.action,
          enabled: d.enabled,
        })
      : await createFlagRule({
          name: d.name.trim(),
          ...(d.description.trim() ? { description: d.description.trim() } : {}),
          target: d.target,
          matchType: d.matchType,
          config,
          severity: d.severity,
          action: d.action,
          enabled: d.enabled,
        });
    setBusy(false);
    if (!r.ok) {
      const fe = fieldErrors(r);
      setErrors(fe);
      setFormError(describeFailure(r));
      return;
    }
    onSaved(r.data, !rule);
  };

  const test = async () => {
    if (!validate()) return;
    setTesting(true);
    const r = await dryRunFlagRule({ ...(rule ? { ruleId: rule.id } : {}), target: d.target, matchType: d.matchType, config: configOf(d) });
    setTesting(false);
    if (!r.ok) {
      setFormError(describeFailure(r));
      return;
    }
    setDry(r.data);
  };

  const summary = [
    ...(errors.name ? [{ key: "name", label: "Rule name", focus: () => nameRef.current?.focus() }] : []),
    ...(errors.keywords ? [{ key: "keywords", label: "Keywords", focus: () => document.querySelector<HTMLElement>("[data-testid=rule-keywords]")?.focus() }] : []),
    ...(errors.fields ? [{ key: "fields", label: "Fields", focus: () => document.querySelector<HTMLElement>("[data-testid=rule-fields] button")?.focus() }] : []),
    ...(errors.field ? [{ key: "field", label: "Field", focus: () => document.querySelector<HTMLElement>("[data-testid=rule-field] button")?.focus() }] : []),
    ...(errors.min || errors.max ? [{ key: "range", label: "Range", focus: () => document.querySelector<HTMLElement>("[data-testid=rule-min]")?.focus() }] : []),
  ];

  return (
    <Card as="section" aria-labelledby="editor-h" className="flex flex-col gap-4 p-4 @2xl:p-6" data-testid="rule-editor">
      <h2 id="editor-h" className="t-h3 text-ink">
        {rule ? `Edit Rule ${rule.name}` : "New Rule"}
      </h2>
      {!RUNS_NOW.has(d.target) ? (
        <InlineAlert tone="info" title={`${TARGET_LABEL[d.target]} rules don't run yet`}>
          The rule is saved now and starts flagging when {TARGET_LABEL[d.target].toLowerCase()} go live on Tenzen.
        </InlineAlert>
      ) : null}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <ErrorSummary items={summary} />
        <div className="grid gap-4 @2xl:grid-cols-2">
          <FormField label="Rule name" required error={errors.name}>
            <Input ref={nameRef} value={d.name} maxLength={120} onChange={(e) => set("name", e.target.value)} data-testid="rule-name" />
          </FormField>
          <FormField label="Applies to" hint={rule ? "Create a new rule to target something else." : undefined}>
            <Select
              options={FLAG_TARGETS.map((t) => ({ value: t, label: TARGET_LABEL[t] }))}
              value={d.target}
              disabled={!!rule}
              onValueChange={(v) => {
                const t = v as FlagTarget;
                // R-4: an action the new target does not offer (hold on inquiries until M3) falls back to flag.
                setD((cur) => ({
                  ...cur,
                  target: t,
                  fields: [],
                  field: "",
                  matchType: cur.matchType === "document_expired" && t !== "supplier" ? "keyword_any" : cur.matchType,
                  action: flagRuleActionsFor(t, { extras: extrasOn, tradeHold: tradeHoldOn }).includes(cur.action) ? cur.action : "flag",
                }));
                setDry(null);
              }}
            />
          </FormField>
          <FormField label="Condition" hint={rule ? "Create a new rule to use another condition." : undefined}>
            <Select
              options={matchOptions}
              value={d.matchType}
              disabled={!!rule}
              onValueChange={(v) => {
                setD((cur) => ({ ...cur, matchType: v as FlagMatchType, fields: [], field: "" }));
                setDry(null);
              }}
            />
          </FormField>
          <FormField label="Severity" hint="High-severity flags put the listing first in the queue when priority is on.">
            <Select
              options={(["low", "medium", "high"] as const).map((s) => ({ value: s, label: SEVERITY[s]!.label }))}
              value={d.severity}
              onValueChange={(v) => set("severity", v as FlagSeverity)}
            />
          </FormField>
        </div>

        {d.matchType === "keyword_any" ? (
          <>
            <FormField label="Keywords" required error={errors.keywords} hint="One per line or separated by commas. Matching ignores case.">
              <Textarea rows={3} value={d.keywords} onChange={(e) => set("keywords", e.target.value)} data-testid="rule-keywords" />
            </FormField>
            {fieldsFor ? (
              <FieldPicker label="Search in (optional, default: all text fields)" options={fieldsFor.text} value={d.fields} onChange={(v) => set("fields", v)} />
            ) : null}
          </>
        ) : null}
        {d.matchType === "field_missing" && fieldsFor ? (
          <FieldPicker label="Fields that must be filled" options={fieldsFor.presence} value={d.fields} onChange={(v) => set("fields", v)} error={errors.fields} />
        ) : null}
        {d.matchType === "numeric_range" && fieldsFor ? (
          <div className="grid gap-4 @2xl:grid-cols-3" data-testid="rule-field">
            <FormField label="Field" required error={errors.field}>
              <Select
                options={fieldsFor.numeric.map((f) => ({ value: f, label: fieldLabel(f) }))}
                value={d.field}
                onValueChange={(v) => set("field", v)}
                placeholder="Choose a field"
              />
            </FormField>
            <FormField label="Flag when at least" error={errors.min} hint="Money in major units, e.g. 1.50">
              <Input inputMode="decimal" value={d.min} onChange={(e) => set("min", e.target.value)} data-testid="rule-min" />
            </FormField>
            <FormField label="Flag when at most" error={errors.max} hint="Leave one side empty for an open range.">
              <Input inputMode="decimal" value={d.max} onChange={(e) => set("max", e.target.value)} />
            </FormField>
          </div>
        ) : null}
        {!fieldsFor && d.matchType !== "keyword_any" ? (
          <p className="t-small text-ink-muted">Field conditions are available for products and suppliers only.</p>
        ) : null}

        <div className="grid gap-4 @2xl:grid-cols-2">
          <FormField label="Action" hint="Hold keeps the listing out of the marketplace until a moderator decides.">
            <Select
              // R-4: the shared list the server enforces (no hold on inquiries until M3; warn only with FF_FLAG_RULE_EXTRAS).
              options={flagRuleActionsFor(d.target, { extras: extrasOn, tradeHold: tradeHoldOn }).map((a) => ({ value: a, label: ACTION_LABEL[a] }))}
              value={d.action}
              onValueChange={(v) => set("action", v as FlagAction)}
            />
          </FormField>
          <FormField label="Description" optional>
            <Input value={d.description} maxLength={1000} onChange={(e) => set("description", e.target.value)} />
          </FormField>
        </div>
        <Switch label="Rule enabled" checked={d.enabled} onCheckedChange={(v) => set("enabled", v)} />

        {dry ? (
          <div data-testid="rule-dry-run">
            <InlineAlert tone="info" title={`${dry.matchCount} ${dry.matchCount === 1 ? "match" : "matches"} in the last 30 days`}>
              {dry.samples.length ? (
                <ul className="mt-1 list-disc pl-5">
                  {dry.samples.slice(0, 5).map((s, i) => (
                    <li key={i}>
                      <span className="t-mono-id">{s.targetId}</span> {s.label}
                    </li>
                  ))}
                </ul>
              ) : (
                "Nothing would have been flagged."
              )}
            </InlineAlert>
          </div>
        ) : null}
        {formError ? (
          <InlineAlert tone="error" title="The rule was not saved">
            {formError}
          </InlineAlert>
        ) : null}
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 @2xl:flex-row @2xl:justify-end">
          <Button type="button" variant="ghost" onClick={() => guard.requestLeave(onCancel)}>
            Cancel
          </Button>
          {extrasOn ? (
            <Button type="button" variant="outline" loading={testing} onClick={() => void test()} data-testid="rule-test">
              Test on Last 30 Days
            </Button>
          ) : null}
          <Button type="submit" variant="primary" loading={busy} data-testid="rule-save">
            Save Rule
          </Button>
        </div>
      </form>
      <UnsavedChangesDialog {...guard.dialogProps} formName={rule ? `Edit Rule ${rule.name}` : "New Rule"} />
    </Card>
  );
}

function FieldPicker({
  label,
  options,
  value,
  onChange,
  error,
}: {
  label: string;
  options: string[];
  value: string[];
  onChange: (v: string[]) => void;
  error?: string | undefined;
}) {
  return (
    <fieldset className="flex flex-col gap-2" data-testid="rule-fields">
      <legend className="t-body-strong mb-1 text-ink">{label}</legend>
      <div className="grid gap-1 @2xl:grid-cols-2 @3xl:grid-cols-3">
        {options.map((f) => (
          <Checkbox
            key={f}
            label={fieldLabel(f)}
            checked={value.includes(f)}
            onCheckedChange={(c) => onChange(c === true ? [...value.filter((x) => x !== f), f] : value.filter((x) => x !== f))}
          />
        ))}
      </div>
      {error ? (
        <p role="alert" className="t-small text-error-strong">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
