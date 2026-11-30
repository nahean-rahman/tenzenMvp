"use client";
// WF-066 HS Code Mapping (D-10, FF_HS_CODE_MAPPING; BR-CAT-04 proposed: duty notes are informational). HS-01 list
// with search and category filter, inline category mapping per code (HS-03), Add Mapping (HS-02), edit (HS-03),
// delete (HS-04) and Import HS List from CSV with a dry run first (HS-07).
import { useMemo, useRef, useState } from "react";
import { Download, Plus, Search } from "lucide-react";
import { hsCodeCreateSchema } from "@tenzen/shared";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  CursorPagination,
  DataTable,
  Dialog,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  Select,
  Textarea,
  useToast,
  type Column,
} from "@tenzen/ui";
import {
  adminCategories,
  createHsCode,
  deleteHsCode,
  describeFailure,
  fieldErrors,
  importHsCodes,
  listHsCodes,
  updateHsCode,
  type AdminCategory,
  type HsCode,
} from "../common/api";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "../common/ui";

interface CatOption {
  id: string;
  label: string;
  slug: string;
}

function categoryOptions(list: AdminCategory[], prefix = ""): CatOption[] {
  return list
    .filter((c) => c.status === "active")
    .flatMap((c) => [
      { id: c.id, label: `${prefix}${c.name}`, slug: c.slug },
      ...categoryOptions(c.children, `${prefix}${c.name} › `),
    ]);
}

export function HsCodesScreen({ initialCategoryId }: { initialCategoryId: string | undefined }) {
  const toast = useToast();
  const cats = useResource(() => adminCategories(), []);
  const options = useMemo(() => (cats.res.state === "ready" ? categoryOptions(cats.res.data.items) : []), [cats.res]);
  const label = useMemo(() => new Map(options.map((o) => [o.id, o.label])), [options]);

  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState(initialCategoryId ?? "any");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [editing, setEditing] = useState<HsCode | "new" | null>(null);
  const [deleting, setDeleting] = useState<HsCode | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [savingRow, setSavingRow] = useState<string | null>(null);

  const { res, reload, set } = useResource(
    () => listHsCodes({ q: q || undefined, categoryId: categoryId === "any" ? undefined : categoryId, cursor }),
    [q, categoryId, cursor],
  );
  const filtered = q !== "" || categoryId !== "any";
  const clear = () => {
    setDraftQ("");
    setQ("");
    setCategoryId("any");
    setCursors([undefined]);
  };

  const remap = async (h: HsCode, value: string) => {
    const categoryIds = value === "none" ? [] : [value, ...h.categoryIds.filter((x) => x !== value)];
    setSavingRow(h.id);
    const r = await updateHsCode(h.id, { categoryIds });
    setSavingRow(null);
    if (!r.ok) {
      toast.toast({ tone: "error", title: `${h.code} not mapped`, description: describeFailure(r) });
      return;
    }
    if (res.state === "ready") set({ ...res.data, items: res.data.items.map((x) => (x.id === h.id ? r.data : x)) });
    toast.toast({
      tone: "success",
      title: value === "none" ? `${h.code} unmapped` : `${h.code} mapped to ${label.get(value) ?? "the category"}`,
    });
  };

  const columns = useMemo<Column<HsCode>[]>(
    () => [
      { id: "code", header: "HS Code", hideable: false, mobile: "title", cell: (h) => <span className="t-mono-id">{h.code}</span> },
      { id: "description", header: "Description", mobile: "field", cell: (h) => h.description },
      {
        id: "category",
        header: "Mapped Category",
        mobile: "field",
        cell: (h) => (
          <div className="flex min-w-48 flex-col gap-1">
            <Select
              aria-label={`Category for ${h.code}`}
              options={[{ value: "none", label: "Not mapped" }, ...options.map((o) => ({ value: o.id, label: o.label }))]}
              value={h.categoryIds[0] ?? "none"}
              disabled={savingRow === h.id || options.length === 0}
              onValueChange={(v) => void remap(h, v)}
            />
            {h.categoryIds.length > 1 ? (
              <span className="t-small text-ink-muted">+{h.categoryIds.length - 1} more</span>
            ) : null}
          </div>
        ),
      },
      {
        id: "duty",
        header: "Duty Notes (EU / US)",
        mobile: "field",
        cell: (h) =>
          h.dutyNotes.eu || h.dutyNotes.us ? (
            <span className="t-small">
              {h.dutyNotes.eu ? `EU ${h.dutyNotes.eu}` : "EU —"} · {h.dutyNotes.us ? `US ${h.dutyNotes.us}` : "US —"}
            </span>
          ) : (
            <span className="text-ink-muted">—</span>
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remap reads the latest list through `res`
    [options, savingRow, res],
  );

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="admin-hs-codes">
      <PageHeader
        title="HS Code Mapping"
        subtitle="Link Harmonized System codes to categories so listings and RFQs get default codes."
        actions={
          <>
            <Button variant="outline" iconLeft={<Download aria-hidden="true" size={16} />} onClick={() => setImportOpen(true)} data-testid="hs-import">
              Import HS List
            </Button>
            <Button variant="primary" iconLeft={<Plus aria-hidden="true" size={16} />} onClick={() => setEditing("new")} data-testid="hs-add">
              Add Mapping
            </Button>
          </>
        }
      />
      <InlineAlert tone="info">Duty notes are informational for buyers and are maintained manually. They are not tariff advice.</InlineAlert>
      <form
        role="search"
        aria-label="Filter HS codes"
        className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 @2xl:flex-row @2xl:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draftQ.trim());
          setCursors([undefined]);
        }}
      >
        <FormField label="Search" className="min-w-0 flex-1">
          <Input
            type="search"
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="Search code or description"
            prefix={<Search aria-hidden="true" size={16} />}
            data-testid="hs-search"
          />
        </FormField>
        <FormField label="Category" className="@2xl:w-72">
          <Select
            options={[{ value: "any", label: "All" }, ...options.map((o) => ({ value: o.id, label: o.label }))]}
            value={categoryId}
            onValueChange={(v) => {
              setCategoryId(v);
              setCursors([undefined]);
            }}
          />
        </FormField>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading HS codes" columns={4} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="HS codes" next="/admin/categories/hs-codes" />
      ) : (
        <>
          <DataTable
            label="HS codes"
            columns={columns}
            rows={res.data.items}
            getRowId={(h) => h.id}
            getRowLabel={(h) => h.code}
            columnToggle={false}
            maxHeightClass="max-h-none"
            rowActions={(h) => (
              <div className="flex items-center justify-end gap-1">
                <Button variant="outline" size="sm" onClick={() => setEditing(h)} aria-label={`Edit ${h.code}`} data-testid="hs-edit">
                  Edit
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setDeleting(h)} aria-label={`Delete ${h.code}`}>
                  Delete
                </Button>
              </div>
            )}
            empty={
              filtered ? (
                <EmptyState
                  title="No HS codes match"
                  description="Try another code, description or category."
                  action={
                    <Button variant="outline" onClick={clear} data-testid="clear-filters">
                      Clear Filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState title="No HS codes yet" description="Add a mapping or import an HS list to start." />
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
      <HsCodeDialog
        target={editing}
        options={options}
        onClose={() => setEditing(null)}
        onSaved={(h, created) => {
          toast.toast({ tone: "success", title: created ? `${h.code} added` : `${h.code} saved` });
          void reload({ quiet: true });
        }}
      />
      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => void reload({ quiet: true })}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting ? `Delete HS code ${deleting.code}?` : "Delete HS code?"}
        description="Its category mappings are removed. Products that already carry this code keep it."
        confirmLabel="Delete HS Code"
        tone="danger"
        {...(deleting ? { requireTyped: deleting.code } : {})}
        onConfirm={async () => {
          if (!deleting) return;
          const r = await deleteHsCode(deleting.id);
          if (!r.ok) throw new Error(describeFailure(r));
          toast.toast({ tone: "success", title: `${deleting.code} deleted` });
          void reload({ quiet: true });
        }}
      />
    </div>
  );
}

function HsCodeDialog({
  target,
  options,
  onClose,
  onSaved,
}: {
  target: HsCode | "new" | null;
  options: CatOption[];
  onClose: () => void;
  onSaved: (h: HsCode, created: boolean) => void;
}) {
  const open = target !== null;
  const existing = target && target !== "new" ? target : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={existing ? `Edit ${existing.code}` : "Add Mapping"}
      description="Codes use 4 to 10 digits with optional dots, like 6305.10."
      size="md"
    >
      {open ? <HsCodeForm key={existing?.id ?? "new"} existing={existing} options={options} onClose={onClose} onSaved={onSaved} /> : null}
    </Dialog>
  );
}

function HsCodeForm({
  existing,
  options,
  onClose,
  onSaved,
}: {
  existing: HsCode | null;
  options: CatOption[];
  onClose: () => void;
  onSaved: (h: HsCode, created: boolean) => void;
}) {
  const [code, setCode] = useState(existing?.code ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [eu, setEu] = useState(existing?.dutyNotes.eu ?? "");
  const [us, setUs] = useState(existing?.dutyNotes.us ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [categoryIds, setCategoryIds] = useState<string[]>(existing?.categoryIds ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!existing && !hsCodeCreateSchema.shape.code.safeParse(code.trim()).success) e.code = "Enter a valid HS code, like 6305.10.";
    if (description.trim().length < 2) e.description = "Describe the goods this code covers.";
    setErrors(e);
    if (e.code) codeRef.current?.focus();
    if (Object.keys(e).length) return;
    setBusy(true);
    const dutyNotes = { eu: eu.trim() || null, us: us.trim() || null };
    const r = existing
      ? await updateHsCode(existing.id, { description: description.trim(), notes: notes.trim() || null, dutyNotes, categoryIds })
      : await createHsCode({
          code: code.trim(),
          description: description.trim(),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          dutyNotes,
          categoryIds,
        });
    setBusy(false);
    if (!r.ok) {
      const fe = fieldErrors(r);
      setErrors({ ...fe, ...(Object.keys(fe).length === 0 || r.status === 409 ? { form: describeFailure(r) } : {}) });
      return;
    }
    onSaved(r.data, !existing);
    onClose();
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      data-testid="hs-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <FormField label="HS code" required error={errors.code}>
          <Input ref={codeRef} value={code} disabled={!!existing} maxLength={14} inputMode="decimal" onChange={(e) => setCode(e.target.value)} data-testid="hs-code" />
        </FormField>
        <FormField label="Description" required error={errors.description}>
          <Input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} data-testid="hs-description" />
        </FormField>
        <FormField label="EU duty note" optional error={errors.eu} hint="For example: GSP 0%.">
          <Input value={eu} maxLength={1000} onChange={(e) => setEu(e.target.value)} />
        </FormField>
        <FormField label="US duty note" optional error={errors.us} hint="For example: 6.3%.">
          <Input value={us} maxLength={1000} onChange={(e) => setUs(e.target.value)} />
        </FormField>
      </div>
      <FormField label="Internal notes" optional>
        <Textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </FormField>
      <fieldset className="flex flex-col gap-2">
        <legend className="t-body-strong mb-1 text-ink">Mapped categories</legend>
        <p className="t-small text-ink-muted">The first category you tick becomes the primary mapping.</p>
        <div className="flex max-h-56 flex-col gap-1 overflow-y-auto rounded-md border border-line p-2">
          {options.map((o) => (
            <Checkbox
              key={o.id}
              label={o.label}
              checked={categoryIds.includes(o.id)}
              onCheckedChange={(c) => setCategoryIds((cur) => (c === true ? [...cur.filter((x) => x !== o.id), o.id] : cur.filter((x) => x !== o.id)))}
            />
          ))}
        </div>
      </fieldset>
      {errors.form ? (
        <p role="alert" className="t-body text-error-strong">
          {errors.form}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 md:flex-row md:justify-end">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} data-testid="hs-save">
          {existing ? "Save Mapping" : "Add Mapping"}
        </Button>
      </div>
    </form>
  );
}

type ImportRow = { code: string; description: string; dutyNotes?: { eu?: string; us?: string }; categorySlugs?: string[] };

/** CSV with a header row: code, description, duty_eu, duty_us, category_slugs (slugs separated by "|"). */
function parseCsv(text: string): ImportRow[] | string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return "Add a header row and at least one code.";
  const split = (l: string) => {
    const out: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]!;
      if (ch === '"') {
        if (quoted && l[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = !quoted;
      } else if (ch === "," && !quoted) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const head = split(lines[0]!).map((h) => h.toLowerCase());
  const idx = (n: string) => head.indexOf(n);
  if (idx("code") < 0 || idx("description") < 0) return "The header row needs at least the columns code and description.";
  return lines.slice(1).map((l) => {
    const c = split(l);
    const get = (n: string) => (idx(n) >= 0 ? (c[idx(n)] ?? "") : "");
    const slugs = get("category_slugs").split("|").map((s) => s.trim()).filter(Boolean);
    const eu = get("duty_eu");
    const us = get("duty_us");
    return {
      code: get("code"),
      description: get("description"),
      ...(eu || us ? { dutyNotes: { ...(eu ? { eu } : {}), ...(us ? { us } : {}) } } : {}),
      ...(slugs.length ? { categorySlugs: slugs } : {}),
    };
  });
}

function ImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onImported: () => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"skip_existing" | "upsert">("skip_existing");
  const [preview, setPreview] = useState<{ created: number; updated: number; skipped: number; errors: { row: number; field?: string; message: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setText("");
    setMode("skip_existing");
    setPreview(null);
    setError(null);
    setBusy(false);
    onOpenChange(false);
  };
  const run = async (dryRun: boolean) => {
    const rows = parseCsv(text);
    if (typeof rows === "string") {
      setError(rows);
      return;
    }
    if (rows.length > 2000) {
      setError("Import up to 2,000 codes at a time.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await importHsCodes({ rows, mode, dryRun });
    setBusy(false);
    if (!r.ok) {
      setError(describeFailure(r));
      return;
    }
    if (dryRun) {
      setPreview(r.data);
      return;
    }
    toast.toast({
      tone: r.data.errors.length ? "warning" : "success",
      title: `${r.data.created} added, ${r.data.updated} updated, ${r.data.skipped} skipped`,
      ...(r.data.errors.length ? { description: `${r.data.errors.length} rows had problems and were not imported.` } : {}),
    });
    onImported();
    close();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        if (o) onOpenChange(true);
        else close();
      }}
      title="Import HS List"
      description="Paste or upload a CSV with the columns code, description, duty_eu, duty_us and category_slugs (separate slugs with |). Check the file first, then import."
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="outline" loading={busy && !preview} onClick={() => void run(true)} data-testid="hs-import-check">
            Check File
          </Button>
          <Button variant="primary" loading={busy && !!preview} disabled={!preview} onClick={() => void run(false)} data-testid="hs-import-run">
            Import Codes
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormField label="CSV file" optional>
          <input
            type="file"
            aria-label="CSV file (optional)"
            accept=".csv,text/csv"
            className="t-body block w-full text-ink file:mr-3 file:min-h-10 file:rounded-md file:border file:border-line file:bg-surface file:px-3"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > 2_000_000) {
                setError("The file is larger than 2 MB. Split it into smaller files.");
                return;
              }
              setText(await file.text());
              setPreview(null);
            }}
          />
        </FormField>
        <FormField label="CSV content" required error={error}>
          <Textarea
            rows={6}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
            }}
            placeholder={"code,description,duty_eu,duty_us,category_slugs\n6305.10,Sacks and bags of jute,GSP 0%,6.3%,jute"}
            data-testid="hs-import-text"
          />
        </FormField>
        <FormField label="Codes that already exist">
          <Select
            options={[
              { value: "skip_existing", label: "Skip them" },
              { value: "upsert", label: "Update them" },
            ]}
            value={mode}
            onValueChange={(v) => {
              setMode(v as typeof mode);
              setPreview(null);
            }}
          />
        </FormField>
        {preview ? (
          <div data-testid="hs-import-preview">
            <InlineAlert tone={preview.errors.length ? "warning" : "success"} title="File checked">
              {preview.created} to add, {preview.updated} to update, {preview.skipped} to skip
              {preview.errors.length ? `, ${preview.errors.length} with problems (not imported):` : "."}
              {preview.errors.length ? (
                <ul className="mt-2 list-disc pl-5">
                  {preview.errors.slice(0, 10).map((e, i) => (
                    <li key={i}>
                      Row {e.row}
                      {e.field ? ` (${e.field})` : ""}: {e.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </InlineAlert>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
