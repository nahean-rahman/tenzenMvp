"use client";
import { deferFocus } from "@tenzen/ui/focus";
import { ArrowLeft, ArrowRight, FileText, Plus, Send, Trash2, X } from "lucide-react";
import Link from "next/link";
import { focusAfter, pickShown } from "@/lib/focus-after";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CURRENCIES,
  EXPORT_MARKET_OPTIONS,
  INCOTERMS,
  PRODUCT_IMAGE_RULE_TEXT,
  exportMarketLabel,
  formatMoney,
  type Currency,
} from "@tenzen/shared";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  Combobox,
  ConflictBanner,
  DOCUMENT_RULE,
  FileUpload,
  FormField,
  IMAGE_RULE,
  IconButton,
  InlineAlert,
  Input,
  MediaGalleryEditor,
  RichTextEditor,
  Select,
  StatusBadge,
  Stepper,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  type MediaItem,
} from "@tenzen/ui";
import {
  createProduct,
  getCategory,
  getCategoryTree,
  getCompany,
  getProduct,
  searchHsCodes,
  submitProduct,
  updateProduct,
  uploadFile,
  type ApiFailure,
  type CategoryAttribute,
  type CategoryNode,
  type HsCode,
  type Product,
} from "../api";
import { LoadFailure, PageSkeleton, SessionExpired } from "../states";
import { ProductNotFound, productFailure } from "./actions";
import { DOC_KIND_LABELS, PRICE_TYPE_LABELS, UNIT_OPTIONS, qty } from "./copy";
import {
  STEPS,
  bodyFromValues,
  draftErrors,
  emptyValues,
  errorsFromIssues,
  fieldLabel,
  rowKey,
  stepOf,
  submitErrors,
  valuesFromProduct,
  type Errors,
  type FormValues,
  type StepIndex,
} from "./product-form-model";

interface Ctx {
  tree: CategoryNode[];
  companyCerts: string[];
}

/** Top-level ancestor of a category id in the tree (or the id itself). */
function topOfFn(tree: readonly CategoryNode[]) {
  const map = new Map<string, string>();
  const walk = (nodes: readonly CategoryNode[], top: string | null) => {
    for (const n of nodes) {
      map.set(n.id, top ?? n.id);
      walk(n.children ?? [], top ?? n.id);
    }
  };
  walk(tree, null);
  return (id: string) => map.get(id) ?? id;
}
function descendants(node: CategoryNode | undefined, prefix = ""): { value: string; label: string }[] {
  if (!node) return [];
  return (node.children ?? []).flatMap((c) => {
    const label = prefix ? `${prefix} › ${c.name}` : c.name;
    return [{ value: c.id, label }, ...descendants(c, label)];
  });
}

/**
 * WF-040 Add Product / WF-041 Edit Product (PRD-02, PRD-03, PRD-04, PRD-05; CAT-01/02; HS-06; UPL-01/02). Four steps
 * per the wireframes with a live listing preview. Editing a live product edits its working revision (BR-PRD-03);
 * ADR-005: a concurrent save answers 409 stale_version and the ConflictBanner offers Reload.
 */
export function ProductForm({
  productId,
  workspaceKey,
}: {
  productId: string | null;
  workspaceKey: string | null;
}) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [tree, company, prod] = await Promise.all([
        getCategoryTree(),
        getCompany(),
        productId ? getProduct(productId) : Promise.resolve(null),
      ]);
      if (!live) return;
      if (!tree.ok) return setFailure(tree);
      if (prod && !prod.ok) return setFailure(prod);
      setFailure(null);
      setCtx({
        tree: tree.data.items,
        companyCerts: company.ok ? company.data.certifications.map((c) => c.name) : [],
      });
      setProduct(prod && prod.ok ? prod.data : null);
    })();
    return () => {
      live = false;
    };
  }, [productId, epoch]);

  const next = productId ? `/supplier/products/${productId}/edit` : "/supplier/products/new";
  if (failure?.status === 404) return <ProductNotFound />;
  if (failure) {
    return (
      <LoadFailure
        failure={failure}
        onRetry={() => {
          setFailure(null);
          setEpoch((e) => e + 1);
        }}
        resource={failure.status === 404 ? "this product" : "the product form"}
        next={next}
        exit={{ href: "/supplier/products", label: "Go to Products" }}
      />
    );
  }
  if (!ctx || (productId && !product)) return <PageSkeleton label="Loading the product form" cards={3} />;
  if (product && !product.allowedActions.includes("edit")) return <Locked product={product} />;
  return (
    <FormBody
      key={`${product?.version ?? "new"}-${epoch}`}
      ctx={ctx}
      product={product}
      workspaceKey={workspaceKey}
      onReload={() => setEpoch((e) => e + 1)}
    />
  );
}

function Locked({ product }: { product: Product }) {
  const why =
    product.status === "pending_review"
      ? "This product is waiting for review, so it can't be edited until moderation decides."
      : product.status === "archived"
        ? "This product is archived. Restore it from the product page to edit it."
        : product.pendingRevision?.status === "pending_review"
          ? "Your earlier changes are waiting for review. Edit again once they are decided."
          : "Your role can view this product but not edit it.";
  return (
    <div className="flex flex-col gap-6" data-testid="product-form-locked">
      <h1 className="t-h1 text-ink">Edit Product</h1>
      <InlineAlert
        tone="info"
        title="Editing isn't available right now"
        action={
          <Button asChild variant="secondary" size="sm">
            <Link href={`/supplier/products/${encodeURIComponent(product.id)}`}>View Product</Link>
          </Button>
        }
      >
        {why}
      </InlineAlert>
    </div>
  );
}

/** A field wrapper the error summary can focus and scroll to. */
function F({ k, children, className }: { k: string; children: ReactNode; className?: string }) {
  return (
    <div data-pf={k} className={className}>
      {children}
    </div>
  );
}

function FormBody({
  ctx,
  product,
  workspaceKey,
  onReload,
}: {
  ctx: Ctx;
  product: Product | null;
  workspaceKey: string | null;
  onReload: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const topOf = useMemo(() => topOfFn(ctx.tree), [ctx.tree]);
  const initial = useMemo(
    () => (product ? valuesFromProduct(product, topOf) : emptyValues()),
    [product, topOf],
  );
  const [v, setV] = useState<FormValues>(initial);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const [step, setStep] = useState<StepIndex>(0);
  const [errors, setErrors] = useState<Errors>({});
  const [showSummary, setShowSummary] = useState(false);
  const [id, setId] = useState<string | null>(product?.id ?? null);
  const [version, setVersion] = useState<number | null>(product?.version ?? null);
  const [status, setStatus] = useState(product?.status ?? null);
  const [busy, setBusy] = useState<"draft" | "submit" | null>(null);
  const [alert, setAlert] = useState<{ tone: "error" | "warning"; text: string } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [expired, setExpired] = useState(false);
  const [catInfo, setCatInfo] = useState<{ id: string; attrs: CategoryAttribute[]; hint: string | null } | null>(
    null,
  );
  const [keyword, setKeyword] = useState("");
  const conflictRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const dirty = JSON.stringify(v) !== baseline;
  const { dialogProps } = useUnsavedChangesGuard(dirty && busy === null);
  const set = <K extends keyof FormValues>(k: K, value: FormValues[K]) => {
    setV((prev) => ({ ...prev, [k]: value }));
    setErrors((e) => {
      if (!e[k as string]) return e;
      const n = { ...e };
      delete n[k as string];
      return n;
    });
  };
  const clearError = (k: string) =>
    setErrors((e) => {
      if (!e[k]) return e;
      const n = { ...e };
      delete n[k];
      return n;
    });

  const categoryId = v.categoryId || v.topCategoryId;
  useEffect(() => {
    if (!categoryId) return;
    let live = true;
    void getCategory(categoryId).then((r) => {
      if (live && r.ok) setCatInfo({ id: categoryId, attrs: r.data.attributes, hint: r.data.hsHint });
    });
    return () => {
      live = false;
    };
  }, [categoryId]);
  const known = catInfo && catInfo.id === categoryId ? catInfo : null;
  const attrDefs = useMemo(() => known?.attrs ?? [], [known]);
  const hsHint = known?.hint ?? null;

  useEffect(() => {
    if (conflict) conflictRef.current?.focus();
  }, [conflict]);

  const topOptions = ctx.tree.map((c) => ({ value: c.id, label: c.name }));
  const subOptions = descendants(ctx.tree.find((c) => c.id === v.topCategoryId));
  const isLive = status === "approved";
  const isNew = id === null;

  const goTo = (s: StepIndex) => {
    setStep(s);
    requestAnimationFrame(() => headingRef.current?.focus());
  };
  const focusField = (key: string) => {
    const s = stepOf(key);
    setStep(s);
    // Two frames: the step change renders first. Not if the person has moved focus since (C6-10).
    deferFocus(
      () => {
        const box =
          formRef.current?.querySelector<HTMLElement>(`[data-pf="${CSS.escape(key)}"]`) ??
          formRef.current?.querySelector<HTMLElement>(`[data-pf="${CSS.escape(key.split(".")[0]!)}"]`);
        const label = box?.querySelector<HTMLLabelElement>("label[for]");
        const target =
          (label ? document.getElementById(label.htmlFor) : null) ??
          box?.querySelector<HTMLElement>("input,textarea,button,[contenteditable='true'],[tabindex]");
        return target;
      },
      { frames: 2, then: (el) => el.closest<HTMLElement>("[data-pf]")?.scrollIntoView({ block: "center" }) },
    );
  };
  const showErrors = (e: Errors) => {
    setErrors(e);
    setShowSummary(true);
    const first = Object.keys(e)[0];
    if (first) focusField(first);
  };

  /** Saves the draft / working revision. Returns the saved product or null (errors shown). */
  const save = async (mode: "draft" | "submit"): Promise<Product | null> => {
    setAlert(null);
    const e = mode === "submit" ? submitErrors(v, attrDefs) : draftErrors(v, attrDefs);
    if (Object.keys(e).length) {
      showErrors(e);
      return null;
    }
    setErrors({});
    setShowSummary(false);
    const body = bodyFromValues(v, attrDefs);
    const r = isNew ? await createProduct(body) : await updateProduct(id!, { ...body, version: version! });
    if (!r.ok) {
      if (r.status === 401) setExpired(true);
      else if (r.status === 409 && r.reason === "stale_version") setConflict(true);
      else if (r.status === 422 && r.issues.length) {
        showErrors(errorsFromIssues(r.issues));
      } else setAlert({ tone: "error", text: productFailure(r, "save this product") });
      return null;
    }
    setId(r.data.id);
    setVersion(r.data.version);
    setStatus(r.data.status);
    setBaseline(JSON.stringify(v));
    if (isNew) window.history.replaceState(null, "", `/supplier/products/${r.data.id}/edit`);
    return r.data;
  };

  const saveDraft = async () => {
    setBusy("draft");
    const p = await save("draft");
    setBusy(null);
    if (p) {
      toast.toast({
        tone: "success",
        title: p.status === "approved" ? "Changes saved as a draft" : "Draft saved",
        description:
          p.status === "approved"
            ? "Buyers keep seeing the live version until you submit and moderation approves."
            : `${p.id} is saved. Submit it for review when it's ready.`,
      });
    }
  };

  const submit = async () => {
    setBusy("submit");
    const p = await save("submit");
    if (!p) return setBusy(null);
    const r = await submitProduct(p.id);
    setBusy(null);
    if (!r.ok) {
      if (r.status === 401) return setExpired(true);
      if (r.status === 422 && r.issues.length) return showErrors(errorsFromIssues(r.issues));
      setAlert({
        tone: r.status === 403 ? "warning" : "error",
        text: productFailure(r, "submit this product"),
      });
      return;
    }
    toast.toast({
      tone: "success",
      title: isLive ? "Changes sent for review" : `${r.data.name} was sent for review`,
      description: isLive
        ? "The live version stays visible until moderation approves the changes."
        : "Moderation usually decides within 24 hours.",
    });
    router.push(`/supplier/products/${encodeURIComponent(r.data.id)}`);
  };

  const next = () => {
    // Step check: only this step's fields, with the submit rules (so the summary stays short).
    const e = Object.fromEntries(
      Object.entries(draftErrors(v, attrDefs)).filter(([k]) => stepOf(k) === step),
    );
    if (Object.keys(e).length) return showErrors(e);
    setShowSummary(false);
    goTo(Math.min(3, step + 1) as StepIndex);
  };

  const summaryItems = showSummary ? Object.keys(errors).map((k) => ({ key: k, label: fieldLabel(k, attrDefs) })) : [];

  // ---- media upload handlers -----------------------------------------------------------------------------------
  const mediaItems: MediaItem[] = v.images.map((i) => ({ id: i.uploadId, url: i.url, name: i.name, alt: i.alt }));
  const preview = v.images[0];

  const previewPrice = (() => {
    const b = bodyFromValues(v, attrDefs);
    if (!b.priceMin) return null;
    const min = formatMoney(b.priceMin);
    return b.priceMax && b.priceMax.amountMinor !== b.priceMin.amountMinor ? `${min} – ${formatMoney(b.priceMax)}` : min;
  })();

  const err = (k: string) => errors[k];

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (step < 3) next();
        else void submit();
      }}
      className="flex flex-col gap-6"
      data-testid="product-form"
    >
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="t-h1 text-ink">{product ? "Edit Product" : "Add New Product"}</h1>
          {status ? <StatusBadge domain="product" status={status} /> : null}
        </div>
        <p className="t-body text-ink-muted">
          {product
            ? isLive
              ? `${product.id} · changes to an approved listing go back to review. Buyers see the live version until they're approved.`
              : `${product.id} · save as a draft any time; submit when it's complete.`
            : "New listings are reviewed by moderation before going live."}
        </p>
        <Stepper steps={STEPS.map((s) => ({ id: s.id, label: s.label }))} current={step} />
      </header>

      {expired ? <SessionExpired next={id ? `/supplier/products/${id}/edit` : "/supplier/products/new"} /> : null}
      {conflict ? (
        <ConflictBanner ref={conflictRef} resource="this product" onReload={onReload}>
          Reload to see the latest version. Your unsaved changes on this page will be lost.
        </ConflictBanner>
      ) : null}
      {alert ? (
        <div data-testid="product-form-alert">
          <InlineAlert tone={alert.tone} onDismiss={() => setAlert(null)}>
            {alert.text}
          </InlineAlert>
        </div>
      ) : null}
      {summaryItems.length ? (
        <div data-testid="error-summary">
          <InlineAlert
            tone="error"
            title={summaryItems.length === 1 ? "Check this field to continue:" : "Check these fields to continue:"}
          >
            <ul className="mt-1 flex flex-col gap-1">
              {summaryItems.map((it) => (
                <li key={it.key}>
                  <button
                    type="button"
                    onClick={() => focusField(it.key)}
                    data-testid="error-summary-item"
                    data-field={it.key}
                    className="t-body min-h-6 rounded-sm text-left text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:min-h-11"
                  >
                    {it.label} ({STEPS[stepOf(it.key)].label})
                  </button>
                </li>
              ))}
            </ul>
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="flex min-w-0 flex-col gap-5">
          <h2 ref={headingRef} tabIndex={-1} className="t-h2 text-ink outline-none" data-testid="product-step">
            {STEPS[step].label}
          </h2>

          {step === 0 ? (
            <>
              <F k="name">
                <FormField label="Product name" required hint="3 to 160 characters." error={err("name")}>
                  <Input
                    value={v.name}
                    maxLength={160}
                    onChange={(e) => set("name", e.target.value)}
                    placeholder="e.g. Premium Heavy-Duty Jute Shopping Bag"
                    data-testid="pf-name"
                  />
                </FormField>
              </F>
              <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                <F k="categoryId">
                  <FormField label="Category" required error={err("categoryId")}>
                    <Select
                      name="topCategory"
                      placeholder="Pick a category"
                      options={topOptions}
                      value={v.topCategoryId || undefined}
                      onValueChange={(val) => {
                        setV((p) => ({ ...p, topCategoryId: val, categoryId: "", attributes: {} }));
                        clearError("categoryId");
                      }}
                    />
                  </FormField>
                </F>
                <F k="subCategory">
                  <FormField
                    label="Sub-category"
                    optional
                    hint={subOptions.length ? undefined : "This category has no sub-categories."}
                  >
                    <Select
                      name="subCategory"
                      placeholder={subOptions.length ? "Pick a sub-category" : "None"}
                      options={subOptions}
                      value={v.categoryId || undefined}
                      disabled={subOptions.length === 0}
                      onValueChange={(val) => setV((p) => ({ ...p, categoryId: val, attributes: {} }))}
                    />
                  </FormField>
                </F>
              </div>
              <F k="hsCode">
                <HsCodeField
                  value={v.hsCode}
                  onChange={(val) => set("hsCode", val)}
                  categoryId={categoryId || null}
                  hint={hsHint}
                  error={err("hsCode")}
                />
              </F>
              <F k="description">
                <FormField
                  label="Description"
                  hint="What buyers should know first: material, sizes, customisation, packing."
                  error={err("description")}
                >
                  <RichTextEditor
                    value={v.description}
                    onChange={(html) => set("description", html)}
                    maxLength={20000}
                    placeholder="Describe the product"
                    minHeight={160}
                  />
                </FormField>
              </F>
              <F k="keywords">
                <FormField
                  label="Keywords"
                  optional
                  hint="Press Enter to add. Up to 20, 40 characters each."
                  error={err("keywords")}
                >
                  <Input
                    value={keyword}
                    maxLength={40}
                    onChange={(e) => setKeyword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        const k = keyword.trim().toLowerCase();
                        if (k && !v.keywords.includes(k) && v.keywords.length < 20) set("keywords", [...v.keywords, k]);
                        setKeyword("");
                      }
                    }}
                    data-testid="pf-keyword"
                  />
                </FormField>
                {v.keywords.length ? (
                  <ul className="mt-2 flex flex-wrap gap-2" aria-label="Keywords added">
                    {v.keywords.map((k) => (
                      <li key={k}>
                        <Chip onRemove={() => set("keywords", v.keywords.filter((x) => x !== k))} removeLabel={`Remove keyword ${k}`}>
                          {k}
                        </Chip>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </F>
            </>
          ) : null}

          {step === 1 ? (
            <>
              {attrDefs.length ? (
                <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                  {attrDefs.map((d) => (
                    <F key={d.key} k={`attributes.${d.key}`}>
                      <AttributeField
                        def={d}
                        value={v.attributes[d.key]}
                        error={err(`attributes.${d.key}`)}
                        onChange={(val) => {
                          setV((p) => ({ ...p, attributes: { ...p.attributes, [d.key]: val } }));
                          clearError(`attributes.${d.key}`);
                        }}
                      />
                    </F>
                  ))}
                </div>
              ) : (
                <p className="t-body text-ink-muted">
                  {categoryId
                    ? "This category has no set specification fields. Add your own below."
                    : "Pick a category in Basic Info to see its specification fields."}
                </p>
              )}
              <F k="customSpecs">
                <fieldset className="flex flex-col gap-3">
                  <legend className="t-body-strong mb-2 text-ink">Custom specifications</legend>
                  {v.customSpecs.map((c, i) => (
                    <div key={c.key} data-pf={`customSpecs.${i}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
                      <Input
                        aria-label={`Specification ${i + 1} name`}
                        // A11Y-12: the row error describes both inputs.
                        aria-describedby={err(`customSpecs.${i}`) ? `spec-err-${c.key}` : undefined}
                        placeholder="e.g. Stitching"
                        value={c.name}
                        maxLength={60}
                        invalid={!!err(`customSpecs.${i}`)}
                        onChange={(e) =>
                          set("customSpecs", v.customSpecs.map((x) => (x.key === c.key ? { ...x, name: e.target.value } : x)))
                        }
                      />
                      <Input
                        aria-label={`Specification ${i + 1} value`}
                        aria-describedby={err(`customSpecs.${i}`) ? `spec-err-${c.key}` : undefined}
                        placeholder="e.g. Double-stitched"
                        value={c.value}
                        maxLength={200}
                        invalid={!!err(`customSpecs.${i}`)}
                        onChange={(e) =>
                          set("customSpecs", v.customSpecs.map((x) => (x.key === c.key ? { ...x, value: e.target.value } : x)))
                        }
                      />
                      <IconButton
                        label={`Remove specification ${i + 1}`}
                        icon={<X size={16} />}
                        variant="ghost"
                        onClick={() => {
                          set("customSpecs", v.customSpecs.filter((x) => x.key !== c.key));
                          // A11Y-04: focus the next row's name (or the previous one, or Add Specification).
                          focusAfter(
                            () =>
                              pickShown('[data-pf^="customSpecs."] input[aria-label$=" name"]', i) ??
                              document.querySelector<HTMLElement>('[data-testid="pf-add-spec"]'),
                          );
                        }}
                      />
                      {err(`customSpecs.${i}`) ? (
                        <p role="alert" id={`spec-err-${c.key}`} className="t-small col-span-3 text-error-strong">
                          {err(`customSpecs.${i}`)}
                        </p>
                      ) : null}
                    </div>
                  ))}
                  {v.customSpecs.length < 30 ? (
                    <div>
                      <Button
                        variant="secondary"
                        size="sm"
                        iconLeft={<Plus aria-hidden="true" size={14} />}
                        onClick={() => set("customSpecs", [...v.customSpecs, { key: rowKey(), name: "", value: "" }])}
                        data-testid="pf-add-spec"
                      >
                        Add Specification
                      </Button>
                    </div>
                  ) : null}
                </fieldset>
              </F>
              <F k="materials">
                <FormField label="Materials" optional error={err("materials")}>
                  <Input value={v.materials} maxLength={500} onChange={(e) => set("materials", e.target.value)} />
                </FormField>
              </F>
              <F k="certifications">
                <fieldset className="flex flex-col gap-2">
                  <legend className="t-body-strong mb-1 text-ink">Certifications</legend>
                  {ctx.companyCerts.length ? (
                    <>
                      <p className="t-small text-ink-muted">Pick from the certifications on your company profile.</p>
                      <div className="flex flex-wrap gap-x-6 gap-y-2">
                        {ctx.companyCerts.map((c) => (
                          <Checkbox
                            key={c}
                            label={c}
                            checked={v.certifications.includes(c)}
                            onCheckedChange={(on) =>
                              set(
                                "certifications",
                                on === true ? [...v.certifications, c] : v.certifications.filter((x) => x !== c),
                              )
                            }
                          />
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="t-small text-ink-muted">
                      Add certifications to your{" "}
                      <Link href="/supplier/company" className="text-brand-orange-ink underline">
                        company profile
                      </Link>{" "}
                      to show them on products.
                    </p>
                  )}
                  {err("certifications") ? (
                    <p role="alert" className="t-small text-error-strong">
                      {err("certifications")}
                    </p>
                  ) : null}
                </fieldset>
              </F>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                <F k="currency">
                  <FormField label="Currency" required error={err("currency")}>
                    <Select
                      name="currency"
                      options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                      value={v.currency}
                      onValueChange={(c) => set("currency", c as Currency)}
                    />
                  </FormField>
                </F>
                <F k="priceType">
                  <FormField label="Price type" required error={err("priceType")}>
                    <Select
                      name="priceType"
                      placeholder="Pick a price type"
                      options={(Object.keys(PRICE_TYPE_LABELS) as (keyof typeof PRICE_TYPE_LABELS)[]).map((k) => ({
                        value: k,
                        label: PRICE_TYPE_LABELS[k],
                      }))}
                      value={v.priceType || undefined}
                      onValueChange={(t) => {
                        set("priceType", t as FormValues["priceType"]);
                        clearError("priceTiers");
                        if (t === "tiered" && v.tiers.length === 0)
                          setV((p) => ({ ...p, priceType: "tiered", tiers: [{ key: rowKey(), minQty: p.moq, price: "" }] }));
                      }}
                    />
                  </FormField>
                </F>
              </div>
              {v.priceType === "fixed" || v.priceType === "range" ? (
                <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                  <F k="priceMin">
                    <FormField
                      label={v.priceType === "fixed" ? `Unit price (${v.currency})` : `Minimum unit price (${v.currency})`}
                      required
                      error={err("priceMin")}
                    >
                      <Input
                        inputMode="decimal"
                        value={v.priceMin}
                        onChange={(e) => set("priceMin", e.target.value)}
                        prefix={v.currency === "USD" ? "$" : "BDT"}
                        data-testid="pf-price-min"
                      />
                    </FormField>
                  </F>
                  {v.priceType === "range" ? (
                    <F k="priceMax">
                      <FormField label={`Maximum unit price (${v.currency})`} required error={err("priceMax")}>
                        <Input
                          inputMode="decimal"
                          value={v.priceMax}
                          onChange={(e) => set("priceMax", e.target.value)}
                          prefix={v.currency === "USD" ? "$" : "BDT"}
                          data-testid="pf-price-max"
                        />
                      </FormField>
                    </F>
                  ) : null}
                </div>
              ) : null}
              {v.priceType === "tiered" ? (
                <F k="priceTiers">
                  <fieldset className="flex flex-col gap-2" data-testid="pf-tiers">
                    <legend className="t-body-strong mb-1 text-ink">Price tiers</legend>
                    <p className="t-small text-ink-muted">Each tier applies from its minimum quantity up to the next tier.</p>
                    {v.tiers.map((t, i) => {
                      const nextMin = v.tiers[i + 1]?.minQty;
                      return (
                        <div key={t.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
                          <F k={`priceTiers.${i}.minQty`}>
                            <FormField label={`Tier ${i + 1} from quantity`} error={err(`priceTiers.${i}.minQty`)}>
                              <Input
                                inputMode="numeric"
                                value={t.minQty}
                                onChange={(e) => {
                                  set("tiers", v.tiers.map((x) => (x.key === t.key ? { ...x, minQty: e.target.value } : x)));
                                  clearError(`priceTiers.${i}.minQty`);
                                }}
                              />
                            </FormField>
                            <p className="t-small mt-1 text-ink-muted">
                              {nextMin && /^\d+$/.test(nextMin) ? `Up to ${qty(Number(nextMin) - 1)}` : "and above"}
                            </p>
                          </F>
                          <F k={`priceTiers.${i}.unitPrice`}>
                            <FormField label={`Tier ${i + 1} unit price (${v.currency})`} error={err(`priceTiers.${i}.unitPrice`)}>
                              <Input
                                inputMode="decimal"
                                value={t.price}
                                prefix={v.currency === "USD" ? "$" : "BDT"}
                                onChange={(e) => {
                                  set("tiers", v.tiers.map((x) => (x.key === t.key ? { ...x, price: e.target.value } : x)));
                                  clearError(`priceTiers.${i}.unitPrice`);
                                }}
                              />
                            </FormField>
                          </F>
                          <div className="pt-7">
                            <IconButton
                              label={`Remove tier ${i + 1}`}
                              icon={<X size={16} />}
                              variant="ghost"
                              onClick={() => set("tiers", v.tiers.filter((x) => x.key !== t.key))}
                            />
                          </div>
                        </div>
                      );
                    })}
                    {err("priceTiers") ? (
                      <p role="alert" className="t-small text-error-strong">
                        {err("priceTiers")}
                      </p>
                    ) : null}
                    {v.tiers.length < 10 ? (
                      <div>
                        <Button
                          variant="secondary"
                          size="sm"
                          iconLeft={<Plus aria-hidden="true" size={14} />}
                          onClick={() => set("tiers", [...v.tiers, { key: rowKey(), minQty: "", price: "" }])}
                        >
                          Add Price Tier
                        </Button>
                      </div>
                    ) : null}
                  </fieldset>
                </F>
              ) : null}
              <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
                <F k="unit">
                  <FormField label="Unit" required error={err("unit")}>
                    <Select
                      name="unit"
                      placeholder="Pick a unit"
                      options={[...new Set([...UNIT_OPTIONS, ...(v.unit ? [v.unit] : [])])].map((u) => ({ value: u, label: u }))}
                      value={v.unit || undefined}
                      onValueChange={(u) => set("unit", u)}
                    />
                  </FormField>
                </F>
                <F k="moq">
                  <FormField label="MOQ" required hint="Minimum order quantity" error={err("moq")}>
                    <Input inputMode="numeric" value={v.moq} onChange={(e) => set("moq", e.target.value)} data-testid="pf-moq" />
                  </FormField>
                </F>
                <F k="monthlyCapacity">
                  <FormField label="Supply ability / month" optional error={err("monthlyCapacity")}>
                    <Input
                      inputMode="numeric"
                      value={v.monthlyCapacity}
                      onChange={(e) => set("monthlyCapacity", e.target.value)}
                    />
                  </FormField>
                </F>
                <F k="availableQty">
                  <FormField label="Available quantity" optional hint="Leave empty for made to order." error={err("availableQty")}>
                    <Input inputMode="numeric" value={v.availableQty} onChange={(e) => set("availableQty", e.target.value)} />
                  </FormField>
                </F>
              </div>
              <F k="incoterms">
                <fieldset className="flex flex-col gap-2">
                  <legend className="t-body-strong mb-1 text-ink">Incoterms offered</legend>
                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    {INCOTERMS.map((t) => (
                      <Checkbox
                        key={t}
                        label={t}
                        checked={v.incoterms.includes(t)}
                        onCheckedChange={(on) =>
                          set("incoterms", on === true ? [...v.incoterms, t] : v.incoterms.filter((x) => x !== t))
                        }
                      />
                    ))}
                  </div>
                </fieldset>
              </F>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <F k="images">
                <div className="flex flex-col gap-2">
                  <h3 className="t-h3 text-ink">Product images</h3>
                  <p className="t-small text-ink-muted">
                    At least 3, up to 10. JPG, PNG or WebP up to 10 MB; the first image is the cover.{" "}
                    <span data-testid="pf-image-rule">{PRODUCT_IMAGE_RULE_TEXT}</span>
                  </p>
                  {err("images") ? (
                    <p role="alert" className="t-small text-error-strong" data-testid="pf-images-error">
                      {err("images")}
                    </p>
                  ) : null}
                  <MediaGalleryEditor
                    label="Product images"
                    items={mediaItems}
                    primaryId={v.images[0]?.uploadId ?? null}
                    maxItems={10}
                    rules={[IMAGE_RULE]}
                    onReorder={(items) =>
                      set(
                        "images",
                        items.map((m) => v.images.find((i) => i.uploadId === m.id)!).filter(Boolean),
                      )
                    }
                    onSetPrimary={(mid) => {
                      const hit = v.images.find((i) => i.uploadId === mid);
                      if (hit) set("images", [hit, ...v.images.filter((i) => i.uploadId !== mid)]);
                    }}
                    onAltChange={(mid, alt) =>
                      set("images", v.images.map((i) => (i.uploadId === mid ? { ...i, alt } : i)))
                    }
                    onRemove={(m) => set("images", v.images.filter((i) => i.uploadId !== m.id))}
                    onUpload={async (file, uctx) => {
                      const uploadId = await uploadFile(file, "product_image", uctx, workspaceKey);
                      setV((p) =>
                        p.images.length >= 10
                          ? p
                          : {
                              ...p,
                              images: [
                                ...p.images,
                                { uploadId, url: `/api/v1/uploads/${uploadId}/content`, name: file.name, alt: "" },
                              ],
                            },
                      );
                      clearError("images");
                      return { id: uploadId };
                    }}
                  />
                </div>
              </F>
              <F k="videoUrl">
                <FormField label="Video link" optional hint="A YouTube or Vimeo link (https://…)." error={err("videoUrl")}>
                  <Input type="url" value={v.videoUrl} onChange={(e) => set("videoUrl", e.target.value)} />
                </FormField>
              </F>
              <F k="documents">
                <div className="flex flex-col gap-2">
                  <h3 className="t-h3 text-ink">Documents</h3>
                  <p className="t-small text-ink-muted">Spec sheets, test reports or certificates. PDF up to 20 MB, up to 10.</p>
                  {v.documents.length ? (
                    <ul className="flex flex-col gap-3" aria-label="Documents added">
                      {v.documents.map((d, i) => (
                        <li key={d.uploadId} className="grid grid-cols-1 items-end gap-2 rounded-md border border-line p-3 @2xl:grid-cols-[auto_minmax(0,1fr)_200px_auto]">
                          <FileText aria-hidden="true" size={20} className="text-ink-muted @max-2xl:hidden @2xl:mb-2.5" />
                          <FormField label={`Document ${i + 1} title`}>
                            <Input
                              value={d.title}
                              maxLength={120}
                              onChange={(e) =>
                                set("documents", v.documents.map((x) => (x.uploadId === d.uploadId ? { ...x, title: e.target.value } : x)))
                              }
                            />
                          </FormField>
                          <FormField label={`Document ${i + 1} type`}>
                            <Select
                              name={`doc-kind-${i}`}
                              options={(Object.keys(DOC_KIND_LABELS) as (keyof typeof DOC_KIND_LABELS)[]).map((k) => ({
                                value: k,
                                label: DOC_KIND_LABELS[k],
                              }))}
                              value={d.kind}
                              onValueChange={(k) =>
                                set(
                                  "documents",
                                  v.documents.map((x) => (x.uploadId === d.uploadId ? { ...x, kind: k as typeof d.kind } : x)),
                                )
                              }
                            />
                          </FormField>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-error-strong @2xl:mb-1"
                            iconLeft={<Trash2 aria-hidden="true" size={14} />}
                            onClick={() => set("documents", v.documents.filter((x) => x.uploadId !== d.uploadId))}
                          >
                            Remove<span className="sr-only"> {d.title}</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {v.documents.length < 10 ? (
                    <FileUpload
                      rules={[DOCUMENT_RULE]}
                      maxFiles={10 - v.documents.length}
                      onUpload={async (file, uctx) => {
                        const uploadId = await uploadFile(file, "product_document", uctx, workspaceKey);
                        setV((p) => ({
                          ...p,
                          documents: [
                            ...p.documents,
                            { uploadId, title: file.name.replace(/\.pdf$/i, "").slice(0, 120), kind: "spec_sheet" },
                          ],
                        }));
                        return { id: uploadId };
                      }}
                    />
                  ) : null}
                </div>
              </F>
              <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                <F k="leadTimeDays">
                  <FormField label="Lead time (days)" required error={err("leadTimeDays")}>
                    <Input
                      inputMode="numeric"
                      value={v.leadTimeDays}
                      onChange={(e) => set("leadTimeDays", e.target.value)}
                      data-testid="pf-lead-time"
                    />
                  </FormField>
                </F>
                <F k="portOfLoading">
                  <FormField label="Port of loading" optional error={err("portOfLoading")}>
                    <Input
                      value={v.portOfLoading}
                      maxLength={80}
                      placeholder="e.g. Chattogram"
                      onChange={(e) => set("portOfLoading", e.target.value)}
                    />
                  </FormField>
                </F>
              </div>
              <F k="exportMarkets">
                <FormField label="Export markets" optional hint="Regions you already ship to." error={err("exportMarkets")}>
                  <Combobox
                    options={EXPORT_MARKET_OPTIONS.filter((c) => !v.exportMarkets.includes(c.value))}
                    value={null}
                    placeholder="Add a market"
                    onValueChange={(c) => {
                      if (c && !v.exportMarkets.includes(c)) set("exportMarkets", [...v.exportMarkets, c]);
                    }}
                  />
                </FormField>
                {v.exportMarkets.length ? (
                  <ul className="mt-2 flex flex-wrap gap-2" aria-label="Export markets added">
                    {v.exportMarkets.map((c) => (
                      <li key={c}>
                        <Chip
                          onRemove={() => set("exportMarkets", v.exportMarkets.filter((x) => x !== c))}
                          removeLabel={`Remove ${exportMarketLabel(c)}`}
                        >
                          {exportMarketLabel(c)}
                        </Chip>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </F>
              <F k="packaging">
                <FormField label="Packaging details" optional error={err("packaging")}>
                  <Textarea value={v.packaging} maxLength={2000} rows={3} onChange={(e) => set("packaging", e.target.value)} />
                </FormField>
              </F>
              <F k="samplePolicy">
                <FormField label="Sample policy" optional error={err("samplePolicy")}>
                  <Textarea
                    value={v.samplePolicy}
                    maxLength={1000}
                    rows={2}
                    placeholder="e.g. Free samples; buyer pays courier"
                    onChange={(e) => set("samplePolicy", e.target.value)}
                  />
                </FormField>
              </F>
            </>
          ) : null}

          <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 @2xl:flex-row @2xl:flex-wrap @2xl:items-center">
            <Button asChild variant="ghost">
              <Link href={id ? `/supplier/products/${encodeURIComponent(id)}` : "/supplier/products"}>Cancel</Link>
            </Button>
            <div className="flex flex-col-reverse gap-2 @2xl:ml-auto @2xl:flex-row @2xl:flex-wrap">
              {step > 0 ? (
                <Button
                  variant="outline"
                  iconLeft={<ArrowLeft aria-hidden="true" size={16} />}
                  onClick={() => goTo((step - 1) as StepIndex)}
                >
                  Back
                </Button>
              ) : null}
              <Button
                variant="secondary"
                loading={busy === "draft"}
                disabled={busy === "submit"}
                onClick={() => void saveDraft()}
                data-testid="pf-save-draft"
              >
                Save as Draft
              </Button>
              {step < 3 ? (
                <Button
                  variant="outline"
                  iconRight={<ArrowRight aria-hidden="true" size={16} />}
                  onClick={next}
                  data-testid="pf-next"
                >
                  Next: {STEPS[(step + 1) as StepIndex].label}
                </Button>
              ) : null}
              <Button
                variant="primary"
                loading={busy === "submit"}
                disabled={busy === "draft"}
                iconLeft={<Send aria-hidden="true" size={16} />}
                onClick={() => void submit()}
                data-testid="pf-submit"
              >
                {isLive ? "Submit Changes for Review" : "Submit for Review"}
              </Button>
            </div>
          </div>
        </Card>

        <aside className="flex flex-col gap-4" aria-label="Listing preview and tips">
          <Card className="flex flex-col gap-3" data-testid="product-preview">
            <p className="t-label-caps text-ink-muted">Live Listing Preview</p>
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- served by the app's file route
              <img src={preview.url} alt={preview.alt || "Cover image"} className="aspect-[4/3] w-full rounded-md object-cover" />
            ) : (
              <div aria-hidden="true" className="aspect-[4/3] w-full rounded-md bg-neutral-100" />
            )}
            <p className="t-body-strong break-words text-ink">{v.name.trim() || "Untitled product"}</p>
            <p className="t-body text-ink">
              {previewPrice ? `${previewPrice}${v.unit ? ` / ${v.unit}` : ""}` : "Price not set"}
            </p>
            <p className="t-small text-ink-muted">
              {v.moq && /^\d+$/.test(v.moq) ? `MOQ ${qty(Number(v.moq))} ${v.unit}`.trim() : "MOQ not set"}
            </p>
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="t-body-strong text-ink">Optimization Tips</h2>
            <ul className="t-small flex list-disc flex-col gap-1 pl-5 text-ink-muted">
              <li>Clear photos from several angles help buyers decide; you need at least 3.</li>
              <li>Price tiers show buyers what larger orders cost.</li>
              <li>Use exact units: buyers filter by MOQ.</li>
            </ul>
          </Card>
          <Card className="flex flex-col gap-2">
            <h2 className="t-body-strong text-ink">Need help listing?</h2>
            <p className="t-small text-ink-muted">Our supplier success team can review your first listings.</p>
            <div>
              <Button asChild variant="secondary" size="sm">
                <Link href="/help#contact">Contact Support</Link>
              </Button>
            </div>
          </Card>
        </aside>
      </div>
      <UnsavedChangesDialog
        {...dialogProps}
        formName={product ? "Edit Product" : "Add New Product"}
        onSaveDraft={async () => {
          await saveDraft();
        }}
      />
    </form>
  );
}

function AttributeField({
  def,
  value,
  error,
  onChange,
}: {
  def: CategoryAttribute;
  value: string | string[] | undefined;
  error: string | undefined;
  onChange: (v: string | string[]) => void;
}) {
  const label = def.unit ? `${def.name} (${def.unit})` : def.name;
  if (def.type === "multiselect") {
    const list = Array.isArray(value) ? value : [];
    return (
      <fieldset className="flex flex-col gap-2">
        <legend className="t-body-strong mb-1 text-ink">
          {label}
          {def.required ? <span aria-hidden="true" className="text-error-strong"> *</span> : null}
        </legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {(def.options ?? []).map((o) => (
            <Checkbox
              key={o}
              label={o}
              checked={list.includes(o)}
              onCheckedChange={(on) => onChange(on === true ? [...list, o] : list.filter((x) => x !== o))}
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
  return (
    <FormField label={label} required={def.required} optional={!def.required} error={error}>
      {def.type === "select" && def.options?.length ? (
        <Select
          name={`attr-${def.key}`}
          placeholder={`Pick ${def.name.toLowerCase()}`}
          options={def.options.map((o) => ({ value: o, label: o }))}
          value={typeof value === "string" && value ? value : undefined}
          onValueChange={onChange}
        />
      ) : (
        <Input
          inputMode={def.type === "number" || def.type === "unit" ? "decimal" : undefined}
          value={typeof value === "string" ? value : ""}
          maxLength={500}
          onChange={(e) => onChange(e.target.value)}
          data-testid={`pf-attr-${def.key}`}
        />
      )}
    </FormField>
  );
}

/** HS code with HS-06 suggestions for the category (FF_HS_CODE_MAPPING); the field stays usable without them. */
function HsCodeField({
  value,
  onChange,
  categoryId,
  hint,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  categoryId: string | null;
  hint: string | null;
  error: string | undefined;
}) {
  const [items, setItems] = useState<HsCode[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      const q = value.trim();
      void searchHsCodes({ ...(q.length >= 2 ? { q } : {}), ...(categoryId ? { categoryId } : {}) }).then((r) => {
        if (live) setItems(r.ok ? r.data.items : []);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [value, categoryId]);
  const suggestions = items.filter((i) => i.code !== value.trim()).slice(0, 5);
  return (
    <div className="flex flex-col gap-2">
      <FormField
        label="HS code"
        optional
        hint={hint ? `Usual code for this category: ${hint}.` : "The customs tariff code, e.g. 6305.10."}
        error={error}
      >
        <Input value={value} maxLength={13} inputMode="decimal" onChange={(e) => onChange(e.target.value)} data-testid="pf-hs" />
      </FormField>
      {suggestions.length ? (
        <div className="flex flex-col gap-1" data-testid="pf-hs-suggestions">
          <p className="t-small text-ink-muted">Suggestions</p>
          <ul className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <li key={s.id}>
                <Button variant="outline" size="sm" onClick={() => onChange(s.code)}>
                  {s.code}
                  <span className="t-small max-w-56 truncate text-ink-muted">{s.description}</span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
