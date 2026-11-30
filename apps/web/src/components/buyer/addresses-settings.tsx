"use client";
import { MapPin, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { phoneSchema, type AddressCreateInput, type AddressUpdateInput } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Combobox,
  ConfirmDialog,
  ConflictBanner,
  Dialog,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  RadioGroup,
  useToast,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { SubmitButton } from "@/components/auth/submit-button";
import { useForm } from "@/components/auth/use-form";
import type { CountryOption } from "@/lib/countries";
import { focusAfter } from "@/lib/focus-after";
import {
  createAddress,
  deleteAddress,
  describeFailure,
  issuesByPath,
  listAddresses,
  updateAddress,
  type Address,
  type AddressPage,
  type AddressType,
  type ApiFailure,
} from "./api";
import { normalisePhone } from "./profile-settings";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "./states";

const NEXT = "/buyer/settings/addresses";
export const ADDRESS_TYPE_LABELS: Record<AddressType, string> = {
  ship_to: "Ship-to",
  bill_to: "Bill-to",
};

/** All of the company's addresses (BUY-03 pages through them; a company has a handful). */
async function loadAll() {
  const items: Address[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await listAddresses(cursor);
    if (!r.ok) return r;
    items.push(...r.data.items);
    if (!r.data.nextCursor) break;
    cursor = r.data.nextCursor;
  }
  return { ok: true as const, data: { items, nextCursor: null } satisfies AddressPage };
}

type Editing = { mode: "create" } | { mode: "edit"; address: Address };
type Pending = { kind: "delete" | "default"; address: Address };

/**
 * WF-029 "Addresses" (spec 04 §13: ship-to, bill-to, default). BUY-03 lists; the Owner adds (BUY-04), edits or makes
 * default (BUY-05) and deletes (BUY-06) with the ADR-005 version; one default per type (BR-ACC-15) is kept by the
 * server. Manager and Viewer see the list read-only (BR-ACC-14).
 */
export function AddressesSettings({
  canEdit,
  countries,
}: {
  canEdit: boolean;
  countries: CountryOption[];
}) {
  const toast = useToast();
  const list = useResource(loadAll);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [conflict, setConflict] = useState(false);
  const [expired, setExpired] = useState(false);
  const [reloading, setReloading] = useState(false);
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (conflict) banner.current?.focus();
  }, [conflict]);
  const countryName = (code: string) => countries.find((x) => x.value === code)?.label ?? code;

  if (list.res.state === "loading")
    return <PanelSkeleton label="Loading your addresses" cards={2} />;
  if (list.res.state === "error") {
    return (
      <PanelLoadFailure
        failure={list.res.failure}
        onRetry={() => void list.reload()}
        resource="your addresses"
        next={NEXT}
      />
    );
  }
  const items = list.res.data.items;

  const reload = async () => {
    setReloading(true);
    await list.reload({ quiet: true });
    setReloading(false);
    setConflict(false);
  };

  /** Throws the plain-language message so ConfirmDialog stays open and shows it; 409 → the conflict banner. */
  const failOrThrow = (r: ApiFailure, what: string): never => {
    if (r.status === 401) setExpired(true);
    if (r.status === 409 && r.reason === "stale_version") {
      setConflict(true);
      setPending(null);
    }
    throw new Error(describeFailure(r, what));
  };

  const confirm = async () => {
    if (!pending) return;
    const a = pending.address;
    if (pending.kind === "delete") {
      const r = await deleteAddress(a.id, a.version);
      if (!r.ok && r.status !== 404) failOrThrow(r, "delete that address");
      toast.toast({ tone: "success", title: `${a.label} was deleted` });
      focusAfter(
        () =>
          document.querySelector<HTMLElement>('[data-testid="address-add"]') ??
          document.getElementById("addr-title"),
      );
    } else {
      const r = await updateAddress(a.id, { version: a.version, isDefault: true });
      if (!r.ok) failOrThrow(r, "change the default address");
      toast.toast({
        tone: "success",
        title: `${a.label} is now your default ${ADDRESS_TYPE_LABELS[a.type].toLowerCase()} address`,
      });
      focusAfter(() => document.querySelector<HTMLElement>(`[data-address-id="${a.id}"]`));
    }
    await list.reload({ quiet: true });
  };

  const group = (type: AddressType) => items.filter((a) => a.type === type);

  return (
    <div
      className="flex flex-col gap-6"
      data-testid="addresses-settings"
      data-can-edit={canEdit ? "true" : "false"}
    >
      {!canEdit ? (
        <div data-testid="addresses-read-only">
          <InlineAlert tone="info" title="View only">
            Only your company Owner can add or change addresses.
          </InlineAlert>
        </div>
      ) : null}
      {expired ? <SessionExpired next={NEXT} /> : null}
      {conflict ? (
        <div data-testid="addresses-conflict">
          <ConflictBanner
            ref={banner}
            resource="this address"
            reloading={reloading}
            onReload={() => void reload()}
          />
        </div>
      ) : null}
      <Card as="section" aria-labelledby="addr-title" className="flex flex-col gap-5">
        <CardHeader
          title={
            <span id="addr-title" tabIndex={-1} className="outline-none">
              Addresses
            </span>
          }
          subtitle="Where suppliers ship your orders and where invoices go. Each type can have one default."
          actions={
            canEdit ? (
              <Button
                variant="secondary"
                iconLeft={<Plus aria-hidden="true" size={16} />}
                onClick={() => setEditing({ mode: "create" })}
                data-testid="address-add"
              >
                Add Address
              </Button>
            ) : null
          }
        />
        {items.length === 0 ? (
          <div data-testid="addresses-empty">
            <EmptyState
              title="No addresses yet"
              description={
                canEdit
                  ? "Add a ship-to address for deliveries and a bill-to address for invoices."
                  : "Your company Owner hasn't added any addresses yet."
              }
              headingLevel={3}
              {...(canEdit
                ? {
                    action: (
                      <Button variant="primary" onClick={() => setEditing({ mode: "create" })}>
                        Add Address
                      </Button>
                    ),
                  }
                : {})}
            />
          </div>
        ) : (
          (["ship_to", "bill_to"] as const).map((type) => (
            <section key={type} aria-labelledby={`addr-${type}`} className="flex flex-col gap-3">
              <h3 id={`addr-${type}`} className="t-h3 text-ink">
                {ADDRESS_TYPE_LABELS[type]} addresses
              </h3>
              {group(type).length === 0 ? (
                <p className="t-body text-ink-muted">
                  No {ADDRESS_TYPE_LABELS[type].toLowerCase()} addresses yet.
                </p>
              ) : (
                <ul className="grid grid-cols-1 gap-4 @3xl:grid-cols-2">
                  {group(type).map((a) => (
                    <li
                      key={a.id}
                      data-testid="address-card"
                      data-address-id={a.id}
                      data-label={a.label}
                      tabIndex={-1}
                      className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 outline-none focus-visible:shadow-focus"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <MapPin aria-hidden="true" size={16} className="text-ink-muted" />
                        <span className="t-body-strong min-w-0 break-words text-ink">
                          {a.label}
                        </span>
                        {a.isDefault ? (
                          <Badge tone="success" data-testid="address-default">
                            Default
                          </Badge>
                        ) : null}
                      </div>
                      <address className="t-body not-italic break-words text-ink">
                        {a.contactName ? <span className="block">{a.contactName}</span> : null}
                        <span className="block">{a.line1}</span>
                        {a.line2 ? <span className="block">{a.line2}</span> : null}
                        <span className="block">
                          {[a.postcode, a.city].filter(Boolean).join(" ")}
                          {a.region ? `, ${a.region}` : ""}
                        </span>
                        <span className="block">{countryName(a.country)}</span>
                        {a.contactPhone ? (
                          <span className="t-small block text-ink-muted">{a.contactPhone}</span>
                        ) : null}
                      </address>
                      {canEdit ? (
                        <div className="flex flex-wrap gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            iconLeft={<Pencil aria-hidden="true" size={16} />}
                            onClick={() => setEditing({ mode: "edit", address: a })}
                          >
                            Edit<span className="sr-only"> {a.label}</span>
                          </Button>
                          {a.isDefault ? null : (
                            <Button
                              variant="ghost"
                              size="sm"
                              iconLeft={<Star aria-hidden="true" size={16} />}
                              onClick={() => setPending({ kind: "default", address: a })}
                            >
                              Make Default<span className="sr-only"> {a.label}</span>
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-error-strong"
                            iconLeft={<Trash2 aria-hidden="true" size={16} />}
                            onClick={() => setPending({ kind: "delete", address: a })}
                          >
                            Delete<span className="sr-only"> {a.label}</span>
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))
        )}
      </Card>

      <AddressDialog
        editing={editing}
        countries={countries}
        onClose={() => setEditing(null)}
        onConflict={() => {
          setEditing(null);
          setConflict(true);
        }}
        onExpired={() => setExpired(true)}
        onSaved={async (a, created) => {
          setEditing(null);
          toast.toast({
            tone: "success",
            title: created ? `${a.label} was added` : `${a.label} was saved`,
          });
          await list.reload({ quiet: true });
          focusAfter(() => document.querySelector<HTMLElement>(`[data-address-id="${a.id}"]`));
        }}
      />

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        title={
          pending?.kind === "delete"
            ? `Delete ${pending.address.label}?`
            : pending
              ? `Make ${pending.address.label} the default ${ADDRESS_TYPE_LABELS[pending.address.type].toLowerCase()} address?`
              : "Confirm"
        }
        description={
          pending?.kind === "delete"
            ? pending.address.isDefault
              ? "This is your default address. After deleting it, this type has no default until you choose one. Orders keep their own copy of the address."
              : "Orders keep their own copy of the address."
            : "It replaces the current default of this type."
        }
        confirmLabel={pending?.kind === "delete" ? "Delete Address" : "Make Default"}
        tone={pending?.kind === "delete" ? "danger" : "default"}
        onConfirm={confirm}
      />
    </div>
  );
}

type Key =
  | "label"
  | "contactName"
  | "contactPhone"
  | "line1"
  | "line2"
  | "city"
  | "region"
  | "postcode"
  | "country";
const LABELS: Record<Key, string> = {
  label: "Label",
  contactName: "Contact name",
  contactPhone: "Contact phone",
  line1: "Address line 1",
  line2: "Address line 2",
  city: "City",
  region: "Region or state",
  postcode: "Postcode",
  country: "Country",
};
const max = (n: number) => (v: string) =>
  v.trim().length > n ? `Use at most ${n} characters.` : null;
const NULLABLE: readonly Key[] = ["contactName", "contactPhone", "line2", "region", "postcode"];

function AddressDialog({
  editing,
  countries,
  onClose,
  onSaved,
  onConflict,
  onExpired,
}: {
  editing: Editing | null;
  countries: CountryOption[];
  onClose: () => void;
  onSaved: (a: Address, created: boolean) => Promise<void> | void;
  onConflict: () => void;
  onExpired: () => void;
}) {
  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(o) => !o && onClose()}
      title={editing?.mode === "edit" ? `Edit ${editing.address.label}` : "Add an address"}
      size="md"
    >
      {editing ? (
        <AddressForm
          key={editing.mode === "edit" ? `${editing.address.id}:${editing.address.version}` : "new"}
          editing={editing}
          countries={countries}
          onCancel={onClose}
          onSaved={onSaved}
          onConflict={onConflict}
          onExpired={onExpired}
        />
      ) : null}
    </Dialog>
  );
}

function AddressForm({
  editing,
  countries,
  onCancel,
  onSaved,
  onConflict,
  onExpired,
}: {
  editing: Editing;
  countries: CountryOption[];
  onCancel: () => void;
  onSaved: (a: Address, created: boolean) => Promise<void> | void;
  onConflict: () => void;
  onExpired: () => void;
}) {
  const a = editing.mode === "edit" ? editing.address : null;
  const [type, setType] = useState<AddressType>(a?.type ?? "ship_to");
  const [isDefault, setIsDefault] = useState(a?.isDefault ?? false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const form = useForm<Key>(
    {
      label: a?.label ?? "",
      contactName: a?.contactName ?? "",
      contactPhone: a?.contactPhone ?? "",
      line1: a?.line1 ?? "",
      line2: a?.line2 ?? "",
      city: a?.city ?? "",
      region: a?.region ?? "",
      postcode: a?.postcode ?? "",
      country: a?.country ?? "",
    },
    {
      label: (v) => (!v.trim() ? "Enter a label, e.g. Hamburg warehouse." : max(60)(v)),
      contactName: max(120),
      contactPhone: (v) =>
        v.trim() && !phoneSchema.safeParse(normalisePhone(v)).success
          ? "Enter the number with its country code, e.g. +49 40 3009 1122."
          : null,
      line1: (v) => (!v.trim() ? "Enter the street address." : max(200)(v)),
      line2: max(200),
      city: (v) => (!v.trim() ? "Enter the city." : max(120)(v)),
      region: max(120),
      postcode: max(20),
      country: (v) => (v ? null : "Choose the country."),
    },
  );

  const value = (k: Key) => {
    const t = form.values[k].trim();
    const v = k === "contactPhone" ? normalisePhone(t) : t;
    return v === "" && NULLABLE.includes(k) ? null : v;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!form.submitAttempt()) return;
    setBusy(true);
    let r;
    if (!a) {
      const body: AddressCreateInput = {
        type,
        label: value("label")!,
        contactName: value("contactName"),
        contactPhone: value("contactPhone"),
        line1: value("line1")!,
        line2: value("line2"),
        city: value("city")!,
        region: value("region"),
        postcode: value("postcode"),
        country: value("country")!,
        isDefault,
      };
      r = await createAddress(body);
    } else {
      const body: Record<string, unknown> = { version: a.version };
      for (const k of Object.keys(LABELS) as Key[]) {
        const before = (a[k] ?? "") as string;
        if (form.values[k].trim() !== before) body[k] = value(k);
      }
      if (type !== a.type) body.type = type;
      if (isDefault !== a.isDefault && isDefault) body.isDefault = true;
      if (Object.keys(body).length === 1) {
        setBusy(false);
        onCancel();
        return;
      }
      r = await updateAddress(a.id, body as AddressUpdateInput);
    }
    setBusy(false);
    if (r.ok) {
      await onSaved(r.data, !a);
      return;
    }
    if (r.status === 401) onExpired();
    if (r.status === 409 && r.reason === "stale_version") return onConflict();
    if (r.status === 422 && r.issues.length && form.setServerErrors(issuesByPath(r.issues)) > 0)
      return;
    setFailure(r);
  };

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4"
      data-testid="address-form"
    >
      {failure ? (
        <InlineAlert tone="error" title="The address wasn't saved">
          {describeFailure(failure)}
        </InlineAlert>
      ) : null}
      <ErrorSummary items={form.summary(LABELS)} />
      <FormField label="Type" required>
        <RadioGroup
          name="type"
          orientation="horizontal"
          value={type}
          onValueChange={(v) => setType(v as AddressType)}
          options={[
            { value: "ship_to", label: "Ship-to (deliveries)" },
            { value: "bill_to", label: "Bill-to (invoices)" },
          ]}
        />
      </FormField>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField
          label={LABELS.label}
          error={form.error("label")}
          required
          className="md:col-span-2"
        >
          <Input {...form.input("label")} data-testid="address-label" />
        </FormField>
        <FormField
          label={LABELS.line1}
          error={form.error("line1")}
          required
          className="md:col-span-2"
        >
          <Input
            autoComplete="address-line1"
            {...form.input("line1")}
            data-testid="address-line1"
          />
        </FormField>
        <FormField
          label={LABELS.line2}
          optional
          error={form.error("line2")}
          className="md:col-span-2"
        >
          <Input autoComplete="address-line2" {...form.input("line2")} />
        </FormField>
        <FormField label={LABELS.city} error={form.error("city")} required>
          <Input autoComplete="address-level2" {...form.input("city")} data-testid="address-city" />
        </FormField>
        <FormField label={LABELS.postcode} optional error={form.error("postcode")}>
          <Input autoComplete="postal-code" {...form.input("postcode")} />
        </FormField>
        <FormField label={LABELS.region} optional error={form.error("region")}>
          <Input autoComplete="address-level1" {...form.input("region")} />
        </FormField>
        <FormField label={LABELS.country} error={form.error("country")} required>
          <Combobox
            name="country"
            options={countries}
            value={form.values.country || null}
            onValueChange={(v) => form.set("country", v ?? "")}
            placeholder="Search countries"
            invalid={!!form.error("country")}
          />
        </FormField>
        <FormField label={LABELS.contactName} optional error={form.error("contactName")}>
          <Input autoComplete="name" {...form.input("contactName")} />
        </FormField>
        <FormField
          label={LABELS.contactPhone}
          optional
          hint="With country code"
          error={form.error("contactPhone")}
        >
          <Input type="tel" autoComplete="tel" {...form.input("contactPhone")} />
        </FormField>
      </div>
      {a?.isDefault ? (
        <p className="t-small text-ink-muted">
          This is the default {ADDRESS_TYPE_LABELS[a.type].toLowerCase()} address.
        </p>
      ) : (
        <Checkbox
          label={`Make this the default ${ADDRESS_TYPE_LABELS[type].toLowerCase()} address`}
          checked={isDefault}
          onCheckedChange={(v) => setIsDefault(v === true)}
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <SubmitButton variant="primary" loading={busy} data-testid="address-save">
          {a ? "Save Address" : "Add Address"}
        </SubmitButton>
      </div>
    </form>
  );
}
