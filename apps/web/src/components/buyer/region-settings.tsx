"use client";
import { useMemo, useState, type FormEvent } from "react";
import { CURRENCIES, UNIT_SYSTEMS, type MeUpdateInput } from "@tenzen/shared";
import {
  Card,
  CardHeader,
  Combobox,
  FormField,
  InlineAlert,
  Select,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import {
  describeFailure,
  getMe,
  updateMe,
  type ApiFailure,
  type MeContext,
  type UnitSystem,
} from "./api";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "./states";
import { UnsavedBar } from "./unsaved-bar";
import { unitsControlShown } from "./region-units";

const NEXT = "/buyer/settings/region";
const CURRENCY_LABELS: Record<(typeof CURRENCIES)[number], string> = {
  USD: "USD – US dollar",
  BDT: "BDT – Bangladeshi taka",
};
const UNIT_LABELS: Record<UnitSystem, string> = {
  metric: "Metric (kg, m)",
  imperial: "Imperial (lb, ft)",
};

/** IANA zones known to this browser (the API canonicalises and validates the name again). */
function timeZoneOptions(current: string) {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  if (!zones.includes(current)) zones = [current, ...zones];
  if (!zones.includes("UTC")) zones = [...zones, "UTC"];
  return zones.map((z) => ({ value: z, label: z.replaceAll("_", " ") }));
}

/**
 * WF-029 "Language & Region" (spec 04 §13): language (English only, D-04 / BR-GEN-16), display currency (BR-GEN-04),
 * time zone, and units only while FF_UNIT_PREFERENCE is on (BR-ACC-16, B-64 (a), approved D-31). ME-03 saves. The
 * units choice converts displayed measurements stored with a convertible unit (lib/units.ts); stored values never
 * change.
 */
export function RegionSettings() {
  const me = useResource(getMe);
  if (me.res.state === "loading") return <PanelSkeleton label="Loading your language and region" />;
  if (me.res.state === "error") {
    return (
      <PanelLoadFailure
        failure={me.res.failure}
        onRetry={() => void me.reload()}
        resource="your language and region"
        next={NEXT}
      />
    );
  }
  const data = me.res.data;
  const u = data.user;
  return (
    <RegionForm
      key={`${u.currency}|${u.timezone}|${u.units ?? ""}`}
      me={data}
      onSaved={(user) => me.set({ ...data, user })}
    />
  );
}

function RegionForm({ me, onSaved }: { me: MeContext; onSaved: (u: MeContext["user"]) => void }) {
  const toast = useToast();
  const user = me.user;
  // BR-ACC-16: the Units control only while FF_UNIT_PREFERENCE is on.
  const unitsOn = unitsControlShown(me.features);
  const initial = {
    currency: user.currency,
    timezone: user.timezone,
    units: user.units ?? "metric",
  };
  const [values, setValues] = useState(initial);
  const [tzError, setTzError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const zones = useMemo(() => timeZoneOptions(user.timezone), [user.timezone]);
  const dirty =
    values.currency !== initial.currency ||
    values.timezone !== initial.timezone ||
    (unitsOn && values.units !== initial.units);
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!values.timezone) {
      setTzError("Choose your time zone.");
      document
        .querySelector<HTMLElement>('[data-testid="region-settings"] [aria-invalid="true"]')
        ?.focus();
      return;
    }
    const body: MeUpdateInput = {};
    if (values.currency !== user.currency) body.currency = values.currency;
    if (values.timezone !== user.timezone) body.timezone = values.timezone;
    if (unitsOn && values.units !== (user.units ?? "metric")) body.units = values.units;
    if (Object.keys(body).length === 0) {
      toast.toast({
        tone: "info",
        title: "Nothing to save",
        description: "You haven't changed anything yet.",
      });
      return;
    }
    setBusy(true);
    const r = await updateMe(body);
    setBusy(false);
    if (r.ok) {
      toast.toast({
        tone: "success",
        title: "Language and region saved",
        ...(body.currency
          ? { description: `Prices now show in ${body.currency} where a conversion is available.` }
          : body.units
            ? {
                description: `Measurements now show in ${UNIT_LABELS[body.units]} where a conversion applies.`,
              }
            : {}),
      });
      onSaved(r.data);
      return;
    }
    if (r.status === 422 && r.issues.some((i) => i.path.endsWith("timezone"))) {
      setTzError("Choose a time zone from the list.");
      return;
    }
    setFailure(r);
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      data-testid="region-settings"
    >
      {failure ? (
        <div data-testid="region-error">
          {failure.status === 401 ? (
            <SessionExpired next={NEXT} />
          ) : (
            <InlineAlert tone="error" title="Your changes weren't saved">
              {describeFailure(failure)}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <Card as="section" aria-labelledby="region-title" className="flex flex-col gap-5">
        <CardHeader
          title={<span id="region-title">Language & Region</span>}
          subtitle="How dates, times and prices are shown to you."
        />
        <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
          <FormField label="Interface language" hint="Only English is available in V1.">
            <Select
              name="locale"
              options={[{ value: "en", label: "English" }]}
              value="en"
              disabled
            />
          </FormField>
          <FormField
            label="Display currency"
            hint="Suppliers' own prices stay in their currency; converted amounts are marked ≈."
          >
            <Select
              name="currency"
              options={CURRENCIES.map((c) => ({ value: c, label: CURRENCY_LABELS[c] }))}
              value={values.currency}
              onValueChange={(v) => setValues((p) => ({ ...p, currency: v as typeof p.currency }))}
            />
          </FormField>
          <FormField label="Time zone" error={tzError ?? undefined} required>
            <Combobox
              name="timezone"
              options={zones}
              value={values.timezone || null}
              placeholder="Search time zones"
              onValueChange={(v) => {
                setTzError(null);
                setValues((p) => ({ ...p, timezone: v ?? "" }));
              }}
            />
          </FormField>
          {unitsOn ? (
            <FormField
              label="Units"
              hint="Weights, lengths and areas are converted for display; quantities like pieces stay as listed."
            >
              <Select
                name="units"
                options={UNIT_SYSTEMS.map((x) => ({ value: x, label: UNIT_LABELS[x] }))}
                value={values.units}
                onValueChange={(v) => setValues((p) => ({ ...p, units: v as UnitSystem }))}
              />
            </FormField>
          ) : null}
        </div>
      </Card>
      <UnsavedBar dirty={dirty} busy={busy} testId="region" onDiscard={() => setValues(initial)} />
      <UnsavedChangesDialog {...dialogProps} formName="Language & Region" />
    </form>
  );
}
