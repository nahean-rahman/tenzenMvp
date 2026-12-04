"use client";
// One SET-01 section as a settings card (06 §14; M5 scope §9 D12). Each value shows with its source; fixed values are
// read-only text (never a disabled control that looks editable), editable values get an editor and are saved with
// SET-02 (changed keys only). Editable today: maintenance mode (BR-ADM-01); the admin IP allowlist and supported
// countries with FF_EDITABLE_PLATFORM_SETTINGS (B-101); order windows with FF_EDITABLE_ORDER_RULES (B-16). The server
// decides `editable` per key, so this form never offers what the API would refuse.
import { useMemo, useState, type FormEvent } from "react";
import {
  Badge,
  Card,
  CardHeader,
  ConfirmDialog,
  FormField,
  InlineAlert,
  Input,
  Switch,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { formatDate } from "@tenzen/shared";
import { UnsavedBar } from "@/components/buyer/unsaved-bar";
import { describeFailure } from "@/components/admin/common/api";
import { DetailSkeleton, LoadFailure, useResource } from "@/components/admin/common/ui";
import {
  getSettingsSection,
  updateSettingsSection,
  type SettingValue,
  type SettingsSection,
  type SettingsSectionView,
} from "./api";
import { SETTING_META, SettingValueView, settingLabel, sourceText } from "./setting-values";

type Draft =
  | { kind: "maintenance"; enabled: boolean; message: string; until: string }
  | { kind: "days"; text: string }
  | { kind: "list"; text: string; upper: boolean };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** ISO date-time → `YYYY-MM-DDTHH:mm` for a datetime-local input (viewer's time zone). */
function toLocalInput(iso: unknown): string {
  if (typeof iso !== "string") return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function draftOf(v: SettingValue): Draft | null {
  if (!v.editable) return null;
  if (v.key === "system.maintenance") {
    const m = isRecord(v.value) ? v.value : {};
    return {
      kind: "maintenance",
      enabled: m.enabled === true,
      message: typeof m.message === "string" ? m.message : "",
      until: toLocalInput(m.until),
    };
  }
  if (typeof v.value === "number") return { kind: "days", text: String(v.value) };
  if (Array.isArray(v.value)) {
    return { kind: "list", text: v.value.map(String).join("\n"), upper: v.key === "marketplace.supported_countries" };
  }
  return null;
}

const splitList = (text: string, upper: boolean) =>
  text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (upper ? s.toUpperCase() : s));

/** Draft → SET-02 value, or a client-side message (the server validates again). */
export function valueOf(d: Draft): { ok: true; value: unknown } | { ok: false; message: string } {
  switch (d.kind) {
    case "maintenance": {
      let until: string | null = null;
      if (d.until) {
        const t = new Date(d.until);
        if (Number.isNaN(t.getTime())) return { ok: false, message: "Enter a valid end time." };
        until = t.toISOString();
      }
      if (d.message.trim().length > 500) return { ok: false, message: "Keep the message to 500 characters." };
      return { ok: true, value: { enabled: d.enabled, message: d.message.trim() || null, until } };
    }
    case "days": {
      const n = Number(d.text);
      if (!/^\d+$/.test(d.text.trim()) || n < 1 || n > 60) return { ok: false, message: "Enter whole days from 1 to 60." };
      return { ok: true, value: n };
    }
    case "list": {
      const items = splitList(d.text, d.upper);
      if (new Set(items).size !== items.length) return { ok: false, message: "Each value at most once." };
      if (d.upper && items.some((c) => !/^[A-Z]{2}$/.test(c)))
        return { ok: false, message: "Use two-letter ISO country codes, e.g. US, DE, BD." };
      return { ok: true, value: items };
    }
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function SettingsSectionCard({
  section,
  title,
  description,
  hideKeys = [],
  next,
}: {
  section: SettingsSection;
  title: string;
  description?: string;
  hideKeys?: readonly string[];
  next: string;
}) {
  const view = useResource(() => getSettingsSection(section), [section]);
  const res = view.res;
  if (res.state === "loading") return <DetailSkeleton label={`Loading ${title}`} />;
  if (res.state === "error") {
    return <LoadFailure failure={res.failure} onRetry={() => void view.reload()} resource={title.toLowerCase()} next={next} />;
  }
  return (
    <SectionForm
      key={JSON.stringify(res.data.values.map((v) => [v.key, v.value, v.editable]))}
      section={section}
      view={res.data}
      title={title}
      {...(description ? { description } : {})}
      hideKeys={hideKeys}
      onSaved={(v) => view.set(v)}
    />
  );
}

function SectionForm({
  section,
  view,
  title,
  description,
  hideKeys,
  onSaved,
}: {
  section: SettingsSection;
  view: SettingsSectionView;
  title: string;
  description?: string;
  hideKeys: readonly string[];
  onSaved: (v: SettingsSectionView) => void;
}) {
  const toast = useToast();
  const values = view.values.filter((v) => !hideKeys.includes(v.key));
  const initial = useMemo(() => {
    const out: Record<string, Draft> = {};
    for (const v of view.values) {
      const d = draftOf(v);
      if (d) out[v.key] = d;
    }
    return out;
  }, [view]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmMaintenance, setConfirmMaintenance] = useState(false);
  const dirty = !same(drafts, initial);
  const { dialogProps } = useUnsavedChangesGuard(dirty);
  const anyEditable = values.some((v) => v.editable);

  const changed = (): { key: string; value: unknown }[] | null => {
    const out: { key: string; value: unknown }[] = [];
    const errs: Record<string, string> = {};
    for (const [key, d] of Object.entries(drafts)) {
      if (same(d, initial[key])) continue;
      const r = valueOf(d);
      if (!r.ok) errs[key] = r.message;
      else out.push({ key, value: r.value });
    }
    setErrors(errs);
    return Object.keys(errs).length ? null : out;
  };

  const save = async () => {
    const payload = changed();
    if (!payload || payload.length === 0) return;
    setBusy(true);
    setFormError(null);
    const r = await updateSettingsSection(section, payload);
    setBusy(false);
    if (r.ok) {
      toast.toast({ tone: "success", title: `${title} saved`, description: "The change is in effect and recorded in the audit log." });
      onSaved(r.data);
      return;
    }
    const errs: Record<string, string> = {};
    for (const i of r.issues) {
      const m = /^values\.(\d+)\./.exec(i.path);
      const key = m ? payload[Number(m[1])]?.key : undefined;
      if (key) errs[key] ??= i.message;
    }
    setErrors(errs);
    setFormError(describeFailure(r));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const m = drafts["system.maintenance"];
    const was = initial["system.maintenance"];
    if (m?.kind === "maintenance" && was?.kind === "maintenance" && m.enabled && !was.enabled) {
      setConfirmMaintenance(true);
      return;
    }
    void save();
  };

  const setDraft = (key: string, d: Draft) => setDrafts((all) => ({ ...all, [key]: d }));

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" data-testid={`settings-section-${section}`}>
      <Card>
        <CardHeader headingLevel="h2" title={title} {...(description ? { subtitle: description } : {})} />
        {formError ? (
          <div className="mb-4" data-testid="settings-save-error">
            <InlineAlert tone="error" title="Your changes were not saved">
              {formError}
            </InlineAlert>
          </div>
        ) : null}
        <dl className="m-0 flex flex-col divide-y divide-line">
          {values.map((v) => {
            const d = drafts[v.key];
            const meta = SETTING_META[v.key];
            return (
              <div
                key={v.key}
                className="grid gap-2 py-3 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-6"
                data-testid={`setting-${v.key}`}
                data-editable={v.editable ? "true" : "false"}
              >
                <dt className="flex flex-col gap-1">
                  <span className="t-body-strong text-ink">{settingLabel(v.key)}</span>
                  <span>
                    <Badge tone={v.editable ? "info" : "neutral"}>{v.editable ? "Editable" : "Fixed"}</Badge>
                  </span>
                  <span className="t-small text-ink-muted">{sourceText(v.source, v.flag, v.editable)}</span>
                </dt>
                <dd className="m-0 min-w-0">
                  {d ? (
                    <Editor k={v.key} draft={d} onChange={(nd) => setDraft(v.key, nd)} error={errors[v.key]} hint={meta?.hint} />
                  ) : (
                    <span className="t-body text-ink" data-testid="setting-value">
                      <SettingValueView k={v.key} value={v.value} />
                    </span>
                  )}
                  {v.updatedAt ? (
                    <span className="t-small mt-1 block text-ink-muted">
                      Last changed {formatDate(v.updatedAt)}
                      {v.updatedBy ? ` by ${v.updatedBy.name}` : ""}
                    </span>
                  ) : null}
                </dd>
              </div>
            );
          })}
        </dl>
      </Card>
      {anyEditable ? (
        <UnsavedBar
          dirty={dirty}
          busy={busy}
          testId={`settings-${section}`}
          saveLabel="Save Settings"
          onDiscard={() => {
            setDrafts(initial);
            setErrors({});
            setFormError(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={confirmMaintenance}
        onOpenChange={setConfirmMaintenance}
        title="Turn on maintenance mode?"
        description="Visitors see the maintenance page on their next request and buyers and suppliers can't work until you turn it off. Staff can still sign in."
        confirmLabel="Turn On Maintenance"
        tone="danger"
        onConfirm={async () => {
          setConfirmMaintenance(false);
          await save();
        }}
      />
      <UnsavedChangesDialog {...dialogProps} formName={title} />
    </form>
  );
}

function Editor({
  k,
  draft,
  onChange,
  error,
  hint,
}: {
  k: string;
  draft: Draft;
  onChange: (d: Draft) => void;
  error: string | undefined;
  hint: string | undefined;
}) {
  const label = settingLabel(k);
  if (draft.kind === "maintenance") {
    return (
      <div className="flex flex-col gap-3" data-testid="maintenance-editor">
        <Switch
          label={draft.enabled ? "Maintenance mode is on" : "Maintenance mode is off"}
          checked={draft.enabled}
          onCheckedChange={(c) => onChange({ ...draft, enabled: c })}
        />
        {hint ? <p className="t-small text-ink-muted">{hint}</p> : null}
        <FormField label="Message for visitors" optional error={error}>
          <Textarea
            value={draft.message}
            onChange={(e) => onChange({ ...draft, message: e.target.value })}
            maxLength={500}
            rows={3}
            data-testid="maintenance-message"
          />
        </FormField>
        <FormField label="Planned end" optional hint="Shown to visitors; maintenance stays on until you turn it off.">
          <Input
            type="datetime-local"
            value={draft.until}
            onChange={(e) => onChange({ ...draft, until: e.target.value })}
            data-testid="maintenance-until"
          />
        </FormField>
      </div>
    );
  }
  if (draft.kind === "days") {
    return (
      <FormField label={label} hint={hint} error={error}>
        <Input
          inputMode="numeric"
          value={draft.text}
          onChange={(e) => onChange({ ...draft, text: e.target.value })}
          className="max-w-32"
          data-testid={`setting-input-${k}`}
        />
      </FormField>
    );
  }
  return (
    <FormField label={label} hint={hint} error={error}>
      <Textarea
        value={draft.text}
        onChange={(e) => onChange({ ...draft, text: e.target.value })}
        rows={4}
        data-testid={`setting-input-${k}`}
      />
    </FormField>
  );
}
