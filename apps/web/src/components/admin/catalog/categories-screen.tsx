"use client";
// WF-065 Category & Taxonomy editor. Left: the TreeEditor (ACAT-01 full tree incl. hidden and archived; add child
// ACAT-02, rename ACAT-03, move up / down ACAT-04). Right: the selected category's form (name, slug, parent,
// description, default HS hint, visibility; ACAT-03 with the ADR-005 version, stale → ConflictBanner), its
// sub-categories, required attributes (ACAT-07), Archive with a reason (ACAT-06) or Delete when unused
// (ACAT-08, FF_CATEGORY_DELETE) and Map HS Codes (WF-066, FF_HS_CODE_MAPPING).
import { deferFocus } from "@tenzen/ui/focus";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { CircleAlert, Plus, X } from "lucide-react";
import { ATTRIBUTE_TYPES, categoryCreateSchema } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  ConflictBanner,
  DataTable,
  Dialog,
  EmptyState,
  FormField,
  IconButton,
  InlineAlert,
  Input,
  Select,
  Textarea,
  TreeEditor,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  type Column,
  type TreeNode,
} from "@tenzen/ui";
import {
  adminCategories,
  archiveCategory,
  createCategory,
  deleteCategory,
  describeFailure,
  fieldErrors,
  reorderCategories,
  setCategoryAttributes,
  updateCategory,
  type AdminCategory,
  type ApiFailure,
  type CategoryAttribute,
} from "../common/api";
import { LoadFailure, PageHeader, ReasonDialog, useResource } from "../common/ui";
import { productCountText } from "./category-counts";

function toNodes(list: AdminCategory[]): TreeNode[] {
  return list.map((c) => ({
    id: c.id,
    label: c.name,
    archived: c.status === "archived",
    meta: `${productCountText(c)}${c.visibility === "hidden" ? " · hidden" : ""}`,
    ...(c.children.length ? { children: toNodes(c.children) } : {}),
  }));
}

function flatten(list: AdminCategory[], out: AdminCategory[] = []): AdminCategory[] {
  for (const c of list) {
    out.push(c);
    flatten(c.children, out);
  }
  return out;
}

function descendantIds(c: AdminCategory): Set<string> {
  return new Set(flatten(c.children).map((x) => x.id));
}

const throwIfFailed = <T,>(r: { ok: true; data: T } | ApiFailure): T => {
  if (!r.ok) throw new Error(describeFailure(r));
  return r.data;
};

export function CategoriesScreen({ deleteOn, hsOn }: { deleteOn: boolean; hsOn: boolean }) {
  const { res, reload } = useResource(() => adminCategories(), []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const all = useMemo(() => (res.state === "ready" ? flatten(res.data.items) : []), [res]);
  const nodes = useMemo(() => (res.state === "ready" ? toNodes(res.data.items) : []), [res]);
  const byId = useMemo(() => new Map(all.map((c) => [c.id, c])), [all]);
  const selected = (selectedId ? byId.get(selectedId) : undefined) ?? all[0] ?? null;
  const topLevel = res.state === "ready" ? res.data.items.filter((c) => c.status === "active").length : 0;

  const siblingsOf = (id: string): AdminCategory[] => {
    const c = byId.get(id);
    if (!c || res.state !== "ready") return [];
    return c.parentId ? (byId.get(c.parentId)?.children ?? []) : res.data.items;
  };

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="admin-categories">
      <PageHeader
        title="Category & Taxonomy"
        subtitle={
          res.state === "ready"
            ? `${topLevel} top-level ${topLevel === 1 ? "category" : "categories"}. Changes apply to search filters and listing forms.`
            : "Changes apply to search filters and listing forms."
        }
        actions={
          <>
            {dirty ? (
              <Badge tone="warning" icon={<CircleAlert size={12} />} data-testid="unsaved-indicator">
                Unsaved changes
              </Badge>
            ) : null}
            {hsOn ? (
              <Button asChild variant="outline">
                <Link href="/admin/categories/hs-codes">Map HS Codes</Link>
              </Button>
            ) : null}
          </>
        }
      />
      {res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the category tree" next="/admin/categories" />
      ) : (
        <div className="grid gap-6 @3xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <Card as="section" aria-labelledby="tree-h" className="min-w-0 p-4 @2xl:p-6">
            <h2 id="tree-h" className="t-h3 mb-4 text-ink">
              Taxonomy
            </h2>
            <TreeEditor
              label="Category tree"
              nodes={nodes}
              loading={res.state === "loading"}
              {...(selected ? { defaultExpanded: selected.parentId ? [selected.parentId] : [] } : {})}
              onSelect={(id) => setSelectedId(id)}
              onAddChild={async (parentId, label) => {
                // The tree keeps focus on the parent (now expanded); selecting the new child edits it.
                throwIfFailed(await createCategory({ name: label, parentId }));
                await reload({ quiet: true });
              }}
              onRename={async (id, label) => {
                const c = byId.get(id);
                if (!c) return;
                const r = await updateCategory(id, { version: c.version, name: label });
                if (!r.ok && r.reason === "stale_version") {
                  await reload({ quiet: true });
                  throw new Error("Someone else changed this category. The tree was reloaded; try again.");
                }
                throwIfFailed(r);
                await reload({ quiet: true });
              }}
              onMove={async (id, direction) => {
                const sib = siblingsOf(id).map((s) => s.id);
                const i = sib.indexOf(id);
                const j = direction === "up" ? i - 1 : i + 1;
                if (i < 0 || j < 0 || j >= sib.length) return;
                [sib[i], sib[j]] = [sib[j]!, sib[i]!];
                throwIfFailed(await reorderCategories({ parentId: byId.get(id)?.parentId ?? null, orderedIds: sib }));
                await reload({ quiet: true });
              }}
            />
            <p className="t-small mt-3 text-ink-muted">
              Select a category to edit it. Use the toolbar to add a sub-category, rename or move it; F2 renames,
              Alt+Arrow keys move.
            </p>
          </Card>
          <div className="min-w-0">
            {res.state === "loading" ? null : selected ? (
              <CategoryForm
                key={`${selected.id}:${selected.version}`}
                category={selected}
                all={all}
                deleteOn={deleteOn}
                hsOn={hsOn}
                onDirty={setDirty}
                onSaved={async (id) => {
                  await reload({ quiet: true });
                  if (id) setSelectedId(id);
                }}
                onRemoved={async () => {
                  setSelectedId(selected.parentId);
                  await reload({ quiet: true });
                }}
                onReload={() => reload({ quiet: true })}
              />
            ) : (
              <EmptyState
                title="No categories yet"
                description="Add the first one with Add Top-level Category in the tree toolbar."
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface FormState {
  name: string;
  slug: string;
  parentId: string;
  description: string;
  hsHint: string;
  visible: boolean;
}

function CategoryForm({
  category: c,
  all,
  deleteOn,
  hsOn,
  onDirty,
  onSaved,
  onRemoved,
  onReload,
}: {
  category: AdminCategory;
  all: AdminCategory[];
  deleteOn: boolean;
  hsOn: boolean;
  onDirty: (d: boolean) => void;
  onSaved: (id?: string) => Promise<void>;
  onRemoved: () => Promise<void>;
  onReload: () => Promise<unknown>;
}) {
  const toast = useToast();
  const initial: FormState = {
    name: c.name,
    slug: c.slug,
    parentId: c.parentId ?? "root",
    description: c.description ?? "",
    hsHint: c.hsHint ?? "",
    visible: c.visibility === "visible",
  };
  const [f, setF] = useState<FormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [attrOpen, setAttrOpen] = useState(false);
  const conflictRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const changed = (Object.keys(initial) as (keyof FormState)[]).filter((k) => f[k] !== initial[k]);
  const dirty = changed.length > 0;
  const guard = useUnsavedChangesGuard(dirty && !busy);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    const next = { ...f, [k]: v };
    setF(next);
    onDirty((Object.keys(initial) as (keyof FormState)[]).some((x) => next[x] !== initial[x]));
  };

  const excluded = descendantIds(c);
  const parentOptions = [
    { value: "root", label: "(Top level)" },
    ...all
      .filter((x) => x.id !== c.id && !excluded.has(x.id) && x.status === "active")
      .map((x) => ({ value: x.id, label: x.parentId ? `— ${x.name}` : x.name })),
  ];

  const save = async () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "Enter a category name.";
    if (!f.slug || !categoryCreateSchema.shape.slug.safeParse(f.slug).success) e.slug = "Use lowercase letters, digits and hyphens, like home-textiles.";
    setErrors(e);
    if (e.name) nameRef.current?.focus();
    if (Object.keys(e).length) return;
    setBusy(true);
    setFormError(null);
    const r = await updateCategory(c.id, {
      version: c.version,
      ...(f.name !== initial.name ? { name: f.name.trim() } : {}),
      ...(f.slug !== initial.slug ? { slug: f.slug } : {}),
      ...(f.parentId !== initial.parentId ? { parentId: f.parentId === "root" ? null : f.parentId } : {}),
      ...(f.description !== initial.description ? { description: f.description || null } : {}),
      ...(f.hsHint !== initial.hsHint ? { hsHint: f.hsHint || null } : {}),
      ...(f.visible !== initial.visible ? { visibility: f.visible ? "visible" : "hidden" } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      if (r.reason === "stale_version") {
        setConflict(true);
        deferFocus(() => conflictRef.current, { task: true });
        return;
      }
      const fe = fieldErrors(r);
      setErrors(fe);
      setFormError(describeFailure(r));
      return;
    }
    toast.toast({ tone: "success", title: `${r.data.name} saved` });
    onDirty(false);
    await onSaved(r.data.id);
  };

  const subColumns: Column<AdminCategory>[] = [
    { id: "name", header: "Name", mobile: "title", hideable: false, cell: (s) => s.name },
    {
      id: "products",
      header: "Products",
      align: "right",
      mobile: "field",
      cell: (s) => <span data-testid="sub-category-products">{productCountText(s, false)}</span>,
    },
    { id: "hs", header: "Default HS", mobile: "field", cell: (s) => s.hsHint ?? "—" },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (s) =>
        s.status === "archived" ? <Badge tone="neutral">Archived</Badge> : s.visibility === "hidden" ? <Badge tone="warning">Hidden</Badge> : <Badge tone="success">Visible</Badge>,
    },
  ];

  const archived = c.status === "archived";
  return (
    <Card as="section" aria-labelledby="edit-h" className="flex flex-col gap-6 p-4 @2xl:p-6" data-testid="category-form">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="edit-h" className="t-h3 text-ink">
          Edit Category
        </h2>
        {archived ? <Badge tone="neutral">Archived</Badge> : null}
      </div>
      {conflict ? (
        <ConflictBanner
          ref={conflictRef}
          resource={`the category ${c.name}`}
          reloading={reloading}
          onReload={async () => {
            setReloading(true);
            onDirty(false);
            await onReload();
            setReloading(false);
          }}
        />
      ) : null}
      {archived ? (
        <InlineAlert tone="info" title="This category is archived">
          It no longer appears in search filters or listing forms. Archived categories can&apos;t be edited.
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
        <div className="grid gap-4 @2xl:grid-cols-2">
          <FormField label="Category name" required error={errors.name}>
            <Input ref={nameRef} value={f.name} maxLength={80} disabled={archived} onChange={(e) => set("name", e.target.value)} data-testid="category-name" />
          </FormField>
          <FormField label="URL slug" required error={errors.slug} hint="Changing it changes the category's web address.">
            <Input value={f.slug} maxLength={80} disabled={archived} onChange={(e) => set("slug", e.target.value.toLowerCase())} data-testid="category-slug" />
          </FormField>
          <FormField label="Parent" error={errors.parentId}>
            <Select options={parentOptions} value={f.parentId} disabled={archived} onValueChange={(v) => set("parentId", v)} />
          </FormField>
          <FormField label="Default HS hint" optional error={errors.hsHint} hint="Suggested HS code for new listings, e.g. 6302.60.">
            <Input value={f.hsHint} maxLength={40} disabled={archived} onChange={(e) => set("hsHint", e.target.value)} />
          </FormField>
        </div>
        <FormField label="Description" optional error={errors.description}>
          <Textarea rows={2} maxLength={2000} value={f.description} disabled={archived} onChange={(e) => set("description", e.target.value)} />
        </FormField>
        <Checkbox
          label="Visible in marketplace"
          hint="Hidden categories stay in the console but not in search filters or the menu."
          checked={f.visible}
          disabled={archived}
          onCheckedChange={(v) => set("visible", v === true)}
        />
        {formError ? (
          <InlineAlert tone="error" title="The category was not saved">
            {formError}
          </InlineAlert>
        ) : null}
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 @2xl:flex-row @2xl:flex-wrap @2xl:justify-between">
          <div className="flex flex-col gap-2 @2xl:flex-row">
            {!archived ? (
              deleteOn && c.productCount === 0 && c.children.length === 0 ? (
                <Button type="button" variant="ghost" className="text-error-strong" onClick={() => setDeleteOpen(true)} data-testid="category-delete">
                  Delete Category
                </Button>
              ) : (
                <Button type="button" variant="ghost" className="text-error-strong" onClick={() => setArchiveOpen(true)} data-testid="category-archive">
                  Archive Category
                </Button>
              )
            ) : null}
          </div>
          <div className="flex flex-col gap-2 @2xl:flex-row">
            {hsOn ? (
              <Button asChild variant="outline">
                <Link href={`/admin/categories/hs-codes?categoryId=${encodeURIComponent(c.id)}`}>Map HS Codes</Link>
              </Button>
            ) : null}
            <Button type="submit" variant="primary" loading={busy} disabled={archived} data-testid="category-save">
              Save Category
            </Button>
          </div>
        </div>
      </form>

      <section aria-labelledby="subs-h" className="flex flex-col gap-3">
        <h3 id="subs-h" className="t-body-strong text-ink">
          Sub-categories
        </h3>
        <DataTable
          label={`Sub-categories of ${c.name}`}
          columns={subColumns}
          rows={c.children}
          getRowId={(s) => s.id}
          columnToggle={false}
          maxHeightClass="max-h-none"
          empty={<p className="t-body px-2 py-4 text-ink-muted">No sub-categories. Use Add Child in the tree toolbar.</p>}
        />
      </section>

      <section aria-labelledby="attrs-h" className="flex flex-col gap-3" data-testid="category-attributes">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="attrs-h" className="t-body-strong text-ink">
            Attributes
          </h3>
          {!archived ? (
            <Button variant="ghost" size="sm" iconLeft={<Plus aria-hidden="true" size={16} />} onClick={() => setAttrOpen(true)} data-testid="attribute-add">
              Add Attribute
            </Button>
          ) : null}
        </div>
        {c.attributes.length === 0 ? (
          <p className="t-body text-ink-muted">No attributes. Suppliers only fill the standard listing fields.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {c.attributes.map((a) => (
              <li key={a.key} className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface py-1 pl-3 pr-1">
                <span className="t-small">
                  {a.name}
                  {a.required ? <span className="text-ink-muted"> (required)</span> : null}
                </span>
                {!archived ? (
                  <IconButton
                    label={`Remove attribute ${a.name}`}
                    icon={<X size={14} />}
                    size="sm"
                    tooltip={false}
                    onClick={async () => {
                      const r = await setCategoryAttributes(c.id, {
                        version: c.version,
                        attributes: c.attributes.filter((x) => x.key !== a.key).map(stripAttr),
                      });
                      if (!r.ok) {
                        toast.toast({ tone: "error", title: "Attribute not removed", description: describeFailure(r) });
                        if (r.reason === "stale_version") await onReload();
                        return;
                      }
                      toast.toast({ tone: "success", title: `${a.name} removed`, description: "Stored product values are kept." });
                      await onSaved(c.id);
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <AttributeDialog
        open={attrOpen}
        onOpenChange={setAttrOpen}
        existing={c.attributes}
        onAdd={async (attr) => {
          const r = await setCategoryAttributes(c.id, { version: c.version, attributes: [...c.attributes.map(stripAttr), attr] });
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: `${attr.name} added to ${c.name}` });
          await onSaved(c.id);
          return null;
        }}
      />
      <ReasonDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={`Archive ${c.name}?`}
        description="It disappears from search filters and listing forms. Categories with live products or active sub-categories can't be archived."
        confirmLabel="Archive Category"
        tone="danger"
        requireTyped={c.name}
        testId="archive-dialog"
        onConfirm={async (reason) => {
          const r = await archiveCategory(c.id, reason);
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: `${c.name} archived` });
          await onSaved(c.id);
          return null;
        }}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete ${c.name}?`}
        description="The category has no products and no sub-categories. Deleting it can't be undone."
        confirmLabel="Delete Category"
        tone="danger"
        requireTyped={c.name}
        onConfirm={async () => {
          const r = await deleteCategory(c.id, c.version);
          if (!r.ok) throw new Error(describeFailure(r));
          toast.toast({ tone: "success", title: `${c.name} deleted` });
          await onRemoved();
        }}
      />
      <UnsavedChangesDialog {...guard.dialogProps} formName={`Edit Category: ${c.name}`} changedCount={changed.length} />
    </Card>
  );
}

const stripAttr = (a: CategoryAttribute): Omit<CategoryAttribute, "id" | "position"> => ({
  key: a.key,
  name: a.name,
  type: a.type,
  options: a.options,
  unit: a.unit,
  required: a.required,
  filterable: a.filterable,
  showOnCard: a.showOnCard,
});

const keyFrom = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "a_$1")
    .slice(0, 50);

const TYPE_LABEL: Record<(typeof ATTRIBUTE_TYPES)[number], string> = {
  text: "Text",
  number: "Number",
  select: "Single choice",
  multiselect: "Multiple choice",
  unit: "Number with unit",
};

function AttributeDialog({
  open,
  onOpenChange,
  existing,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  existing: CategoryAttribute[];
  onAdd: (a: Omit<CategoryAttribute, "id" | "position">) => Promise<ApiFailure | null>;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<(typeof ATTRIBUTE_TYPES)[number]>("text");
  const [options, setOptions] = useState("");
  const [unit, setUnit] = useState("");
  const [required, setRequired] = useState(false);
  const [filterable, setFilterable] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const close = () => {
    setName("");
    setType("text");
    setOptions("");
    setUnit("");
    setRequired(false);
    setFilterable(false);
    setErrors({});
    setBusy(false);
    onOpenChange(false);
  };
  const submit = async () => {
    const key = keyFrom(name);
    const opts = options.split(",").map((o) => o.trim()).filter(Boolean);
    const e: Record<string, string> = {};
    if (!name.trim() || !key) e.name = "Enter an attribute name, like Fibre content.";
    else if (existing.some((a) => a.key === key)) e.name = "This category already has an attribute with this name.";
    if ((type === "select" || type === "multiselect") && opts.length < 2) e.options = "Add at least two options, separated by commas.";
    if (type === "unit" && !unit.trim()) e.unit = "Enter the unit, like GSM or cm.";
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    const f = await onAdd({
      key,
      name: name.trim(),
      type,
      options: type === "select" || type === "multiselect" ? opts : [],
      unit: type === "unit" ? unit.trim() : null,
      required,
      filterable,
      showOnCard: false,
    });
    setBusy(false);
    if (!f) return close();
    setErrors({ form: describeFailure(f) });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        if (o) onOpenChange(true);
        else close();
      }}
      title="Add Attribute"
      description="Suppliers fill attributes when they list a product in this category."
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="attr-form" variant="primary" loading={busy} data-testid="attribute-submit">
            Add Attribute
          </Button>
        </>
      }
    >
      <form
        id="attr-form"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="Attribute name" required error={errors.name}>
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="attribute-name" />
        </FormField>
        <FormField label="Type">
          <Select
            options={ATTRIBUTE_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
            value={type}
            onValueChange={(v) => setType(v as typeof type)}
          />
        </FormField>
        {type === "select" || type === "multiselect" ? (
          <FormField label="Options" required error={errors.options} hint="Separate options with commas.">
            <Input value={options} onChange={(e) => setOptions(e.target.value)} />
          </FormField>
        ) : null}
        {type === "unit" ? (
          <FormField label="Unit" required error={errors.unit}>
            <Input value={unit} maxLength={20} onChange={(e) => setUnit(e.target.value)} />
          </FormField>
        ) : null}
        <Checkbox label="Required for new listings" checked={required} onCheckedChange={(v) => setRequired(v === true)} />
        <Checkbox label="Use as a search filter" checked={filterable} onCheckedChange={(v) => setFilterable(v === true)} />
        {errors.form ? (
          <p role="alert" className="t-body text-error-strong">
            {errors.form}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

