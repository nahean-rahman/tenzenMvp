"use client";
// WF-047 "Templates" (B-08, BR-QT-11 approved D-31; FF_QUOTATION_TEMPLATES): the supplier company's quotation templates
// (SQT-09) beside the composer. "Use" prefills the composer's terms (quotation-model applyTemplate: never the product,
// quantity or unit price); "Save Current as Template" stores the composer's terms under a name (SQT-10); "Manage"
// renames (SQT-11, ADR-005 version) and deletes (SQT-12). Per company; owner, manager and sales
// (`supplier.quotations.write`), so the composer shows the panel only to writers outside view-as sessions.
import { Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  ConfirmDialog,
  DateText,
  Dialog,
  FormField,
  IconButton,
  InlineAlert,
  Input,
  Skeleton,
  useToast,
} from "@tenzen/ui";
import {
  createQuotationTemplate,
  deleteQuotationTemplate,
  describeFailure,
  listQuotationTemplates,
  updateQuotationTemplate,
  type ApiFailure,
  type QuotationTemplate,
} from "./api";
import type { TemplateTerms } from "./quotation-model";

const NAME_MAX = 120;

type Load =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; items: QuotationTemplate[]; nextCursor: string | null };

export function TemplatesPanel({
  disabled,
  currentTerms,
  onUse,
}: {
  /** The composer is read-only (locked source, conflict): Use and Save are not offered. */
  disabled: boolean;
  /** The composer's terms now, for "Save Current as Template". */
  currentTerms: () => TemplateTerms;
  onUse: (t: QuotationTemplate) => void;
}) {
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [moreBusy, setMoreBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [managing, setManaging] = useState(false);

  const toLoad = (r: Awaited<ReturnType<typeof listQuotationTemplates>>): Load =>
    r.ok ? { state: "ready", items: r.data.items, nextCursor: r.data.nextCursor } : { state: "error", failure: r };
  const fetchFirst = useCallback(() => listQuotationTemplates().then((r) => setLoad(toLoad(r))), []);
  useEffect(() => {
    let live = true;
    void listQuotationTemplates().then((r) => {
      if (live) setLoad(toLoad(r));
    });
    return () => {
      live = false;
    };
  }, []);

  const more = async () => {
    if (load.state !== "ready" || !load.nextCursor) return;
    setMoreBusy(true);
    const r = await listQuotationTemplates(load.nextCursor);
    setMoreBusy(false);
    if (r.ok) setLoad({ state: "ready", items: [...load.items, ...r.data.items], nextCursor: r.data.nextCursor });
  };
  const replace = (items: QuotationTemplate[]) =>
    setLoad((l) => (l.state === "ready" ? { ...l, items } : { state: "ready", items, nextCursor: null }));

  return (
    <Card as="section" aria-labelledby="templates-h" className="flex min-w-0 flex-col gap-3" data-testid="quotation-templates">
      <div className="flex items-center justify-between gap-2">
        <h2 id="templates-h" className="t-h3 text-ink">
          Templates
        </h2>
        {load.state === "ready" && load.items.length ? (
          <Button variant="ghost" size="sm" onClick={() => setManaging(true)} data-testid="templates-manage">
            Manage
          </Button>
        ) : null}
      </div>
      {load.state === "loading" ? (
        <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-label="Loading templates">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      ) : load.state === "error" ? (
        <InlineAlert
          tone="error"
          title="We couldn't load your templates"
          action={
            <Button variant="outline" size="sm" onClick={() => void fetchFirst()}>
              Try Again
            </Button>
          }
        >
          {describeFailure(load.failure, "load")}
        </InlineAlert>
      ) : load.items.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="templates-empty">
          No templates yet. Fill in your usual terms, then save them as a template to reuse them.
        </p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Quotation templates">
          {load.items.map((t) => (
            <li key={t.id} className="flex min-w-0 items-center justify-between gap-2" data-testid="quotation-template">
              <div className="min-w-0">
                <p className="t-body-strong text-ink [overflow-wrap:anywhere]">{t.name}</p>
                <p className="t-small text-ink-muted">
                  Updated <DateText value={t.updatedAt} />
                </p>
              </div>
              {!disabled ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => onUse(t)}
                  aria-label={`Use template ${t.name}`}
                  data-testid="quotation-template-use"
                >
                  Use
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {load.state === "ready" && load.nextCursor ? (
        <Button variant="ghost" size="sm" className="self-start" loading={moreBusy} onClick={() => void more()}>
          Show More Templates
        </Button>
      ) : null}
      {!disabled && load.state === "ready" ? (
        <Button variant="secondary" onClick={() => setSaving(true)} data-testid="templates-save-current">
          Save Current as Template
        </Button>
      ) : null}

      {saving ? (
        <NameDialog
          title="Save these terms as a template"
          description="Saves the terms of this quotation (not the product, quantity or price) for your whole team."
          confirmLabel="Save Template"
          initial=""
          onClose={() => setSaving(false)}
          onSubmit={async (name) => {
            const r = await createQuotationTemplate({ name, terms: currentTerms() });
            if (!r.ok) return r;
            replace(load.state === "ready" ? [r.data, ...load.items] : [r.data]);
            toast.toast({ tone: "success", title: `Template “${r.data.name}” saved` });
            setSaving(false);
            return null;
          }}
        />
      ) : null}
      {managing && load.state === "ready" ? (
        <ManageDialog items={load.items} onClose={() => setManaging(false)} onChanged={replace} reload={fetchFirst} />
      ) : null}
    </Card>
  );
}

/** Name entry for save / rename (1–120 characters, unique per company: 409 `already_exists`). */
function NameDialog({
  title,
  description,
  confirmLabel,
  initial,
  onClose,
  onSubmit,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  initial: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<ApiFailure | null>;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const n = name.trim();
    if (!n) return setError("Give the template a name.");
    setBusy(true);
    setError(null);
    const f = await onSubmit(n);
    setBusy(false);
    if (f) {
      setError(
        f.status === 409 && f.reason === "already_exists"
          ? "Your company already has a template with this name. Choose another name."
          : f.status === 409
            ? "Someone on your team changed this template. Close this and try again."
            : (f.issues[0]?.message ?? describeFailure(f)),
      );
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={title}
      description={description}
      size="sm"
      mobileSheet="auto"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()} data-testid="template-name-confirm">
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField label="Template name" required error={error ?? undefined}>
          <Input
            value={name}
            maxLength={NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            invalid={!!error}
            data-testid="template-name"
          />
        </FormField>
      </form>
    </Dialog>
  );
}

/** Rename (SQT-11) and delete (SQT-12) the company's templates. */
function ManageDialog({
  items,
  onClose,
  onChanged,
  reload,
}: {
  items: QuotationTemplate[];
  onClose: () => void;
  onChanged: (items: QuotationTemplate[]) => void;
  reload: () => Promise<void>;
}) {
  const toast = useToast();
  const [renaming, setRenaming] = useState<QuotationTemplate | null>(null);
  const [deleting, setDeleting] = useState<QuotationTemplate | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Quotation templates"
      description="Templates are shared by everyone in your company who can send quotations."
      size="md"
      mobileSheet="auto"
      footer={
        <Button variant="outline" onClick={onClose}>
          Done
        </Button>
      }
    >
      <ul className="flex flex-col gap-2" aria-label="Your quotation templates" data-testid="templates-dialog">
        {items.map((t) => (
          <li key={t.id} className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-line p-3" data-testid="template-row">
            <div className="min-w-0">
              <p className="t-body-strong text-ink [overflow-wrap:anywhere]">{t.name}</p>
              <p className="t-small text-ink-muted">
                Updated <DateText value={t.updatedAt} />
                {t.createdBy ? ` · created by ${t.createdBy.name}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <IconButton label={`Rename template ${t.name}`} icon={<Pencil size={16} />} variant="ghost" size="sm" onClick={() => setRenaming(t)} data-testid="template-rename" />
              <IconButton label={`Delete template ${t.name}`} icon={<Trash2 size={16} />} variant="ghost" size="sm" onClick={() => setDeleting(t)} data-testid="template-delete" />
            </div>
          </li>
        ))}
      </ul>
      {renaming ? (
        <NameDialog
          title={`Rename template ${renaming.name}?`}
          description="Only the name changes; the saved terms stay the same."
          confirmLabel="Rename"
          initial={renaming.name}
          onClose={() => setRenaming(null)}
          onSubmit={async (name) => {
            const r = await updateQuotationTemplate(renaming.id, { version: renaming.version, name });
            if (!r.ok) {
              if (r.status === 409 && r.reason !== "already_exists") void reload();
              return r;
            }
            onChanged(items.map((x) => (x.id === r.data.id ? r.data : x)));
            toast.toast({ tone: "success", title: "Template renamed" });
            setRenaming(null);
            return null;
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting ? `Delete template ${deleting.name}?` : "Delete template?"}
        description="It is removed for your whole team. Quotations already made from it are not changed."
        confirmLabel="Delete Template"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          const r = await deleteQuotationTemplate(deleting.id);
          if (!r.ok && r.status !== 404) throw new Error(describeFailure(r));
          onChanged(items.filter((x) => x.id !== deleting.id));
          setDeleting(null);
          toast.toast({ tone: "success", title: "Template deleted" });
        }}
      />
    </Dialog>
  );
}
