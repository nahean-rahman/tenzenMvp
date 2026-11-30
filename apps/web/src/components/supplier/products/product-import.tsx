"use client";
import { CircleAlert, CircleCheckBig, CircleX, Copy, Download, FileSpreadsheet, ImageUp } from "lucide-react";
import Link from "next/link";
import { PRODUCT_IMAGE_RULE_TEXT } from "@tenzen/shared";
import { focusAfter, pickShown } from "@/lib/focus-after";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FileUpload,
  FormField,
  IMAGE_RULE,
  IconButton,
  InlineAlert,
  Input,
  MB,
  RecordId,
  Select,
  Stepper,
  useToast,
  type FileRule,
  type UploadItem,
} from "@tenzen/ui";
import {
  commitProductImport,
  createProductImport,
  describeFailure,
  getCategoryTree,
  importTemplateUrl,
  uploadFile,
  UploadError,
  type ProductImport as ImportData,
  type ProductImportIssue,
} from "../api";
import { SessionExpired } from "../states";
import { categoryOptions } from "./product-list";
import { qty } from "./copy";

/** CSV only (the server accepts text/csv up to 20 MB). Browsers label CSV files inconsistently, so the extension decides. */
const CSV_RULE: FileRule = {
  kind: "document",
  mimeTypes: ["text/csv", "application/vnd.ms-excel", "text/plain", "application/csv", ""],
  extensions: ["csv"],
  maxBytes: 20 * MB,
};
// UX-27: images come before the CSV (the CSV's images column holds their references), so they are a step.
const STEPS = [
  { id: "template", label: "Download Template" },
  { id: "images", label: "Upload Images" },
  { id: "upload", label: "Upload CSV" },
  { id: "validate", label: "Validate" },
  { id: "import", label: "Import" },
];

function Stat({ label, value, icon, testId }: { label: string; value: number; icon: ReactNode; testId: string }) {
  return (
    <Card className="flex items-center gap-3" data-testid={testId}>
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink">
        {icon}
      </span>
      <div>
        <p className="t-small text-ink-muted">{label}</p>
        <p className="t-h2 text-ink tabular-nums">{qty(value)}</p>
      </div>
    </Card>
  );
}

/** The `images` cell separator the importer splits on (PRD-12, LIST_SEP). */
const IMAGE_SEP = ";";

/** A row's product name, or "Row N" when the row has none. */
const rowLabel = (e: ProductImportIssue) => (e.product ? e.product : `Row ${e.row}`);

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * WF-042 "Upload product images" step (S1): the `images` column takes product_image upload ids (PRD-12), so the
 * supplier uploads the photos here through UPL-01/02 (purpose product_image, the same path as the product form) and
 * copies each reference, or all of them as one `images` cell. An image can be used on one row only, so the list is
 * cleared between products.
 */
function ImageReferences({
  workspaceKey,
  onUploaded,
}: {
  workspaceKey: string | null;
  /** Called once references exist (moves the stepper past "Upload Images"). */
  onUploaded: () => void;
}) {
  const toast = useToast();
  // The references follow the upload list (removing a file there removes its reference). FileUpload reports changes
  // from inside its state update, so the copy is taken on a microtask; reports from a cleared list are dropped.
  const [items, setItems] = useState<readonly UploadItem[]>([]);
  const [uploadKey, setUploadKey] = useState(0);
  const currentKey = useRef(0);
  const refs = items.flatMap((i) =>
    i.status === "done" && i.result?.id ? [{ key: i.id, name: i.name, uploadId: i.result.id }] : [],
  );
  const rowValue = refs.map((r) => r.uploadId).join(IMAGE_SEP);
  const hasRefs = refs.length > 0;
  useEffect(() => {
    if (hasRefs) onUploaded();
  }, [hasRefs, onUploaded]);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.toast({ tone: "success", title: `${what} copied.` });
    } catch {
      toast.toast({
        tone: "error",
        title: "Copy didn't work in this browser.",
        description: "Select the reference and copy it instead.",
      });
    }
  };

  return (
    <Card className="flex flex-col gap-4" data-testid="import-images">
      <div className="flex flex-col gap-1">
        <h2 id="import-images-h" className="t-h3 text-ink">
          Upload product images
        </h2>
        <p className="t-small text-ink-muted">
          Each row needs at least 3 images in the <span className="t-mono-id">images</span> column. Upload the photos
          for one product, then paste their references into that row. An image can be used on one row only, so clear
          the list before the next product.
        </p>
        <p className="t-small text-ink-muted" data-testid="import-image-rule">
          {PRODUCT_IMAGE_RULE_TEXT} JPG, PNG or WebP up to 10 MB.
        </p>
      </div>
      <div data-testid="import-images-upload">
        {/* UX-27: one list. Each uploaded file shows its reference and a copy button in the upload list itself. */}
        <div data-testid="import-image-refs">
          <FileUpload
            key={uploadKey}
            label="product images"
            rules={[IMAGE_RULE]}
            maxFiles={10}
            onItemsChange={(next) => {
              const listKey = uploadKey;
              queueMicrotask(() => {
                if (listKey === currentKey.current) setItems(next);
              });
            }}
            onUpload={async (file, uctx) => ({ id: await uploadFile(file, "product_image", uctx, workspaceKey) })}
            itemExtra={(it) => {
              const id = it.status === "done" ? it.result?.id : undefined;
              if (!id) return null;
              return (
                <div className="flex items-center gap-2 rounded-md bg-slate-teal-25 px-3 py-1" data-testid="import-image-ref">
                  <span className="sr-only">{it.name}, reference </span>
                  <span aria-hidden="true" className="t-small shrink-0 text-ink-muted">
                    Reference
                  </span>
                  <code className="t-mono-id min-w-0 flex-1 truncate text-ink" title={id} data-testid="import-image-ref-id">
                    {id}
                  </code>
                  <IconButton
                    label={`Copy the reference for ${it.name}`}
                    icon={<Copy size={16} />}
                    size="sm"
                    variant="outline"
                    onClick={() => void copy(id, "Image reference")}
                  />
                </div>
              );
            }}
          />
        </div>
      </div>
      {refs.length ? (
        <>
          <FormField
            label="Images cell for one row"
            hint={`All ${refs.length} references, separated by semicolons. Paste it into the images column of one product.`}
          >
            <Input readOnly value={rowValue} onFocus={(e) => e.currentTarget.select()} data-testid="import-images-row-value" />
          </FormField>
          {refs.length < 3 ? (
            <p className="t-small text-ink-muted" data-testid="import-images-short">
              Add {3 - refs.length} more {3 - refs.length === 1 ? "image" : "images"}: a row needs at least 3.
            </p>
          ) : null}
          <div className="flex flex-col gap-2 @2xl:flex-row">
            <Button
              variant="secondary"
              iconLeft={<Copy aria-hidden="true" size={16} />}
              onClick={() => void copy(rowValue, "References for one row")}
              data-testid="import-images-copy-all"
            >
              Copy All for One Row
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                currentKey.current = uploadKey + 1;
                setUploadKey(uploadKey + 1);
                setItems([]);
                // A11Y-04: this button goes away with the list; continue at the section heading.
                focusAfter(() => document.getElementById("import-images-h"));
              }}
              data-testid="import-images-clear"
            >
              Clear List for the Next Product
            </Button>
          </div>
        </>
      ) : (
        <EmptyState
          icon={<ImageUp aria-hidden="true" size={24} />}
          headingLevel={3}
          title="No images uploaded yet"
          description="Uploaded images appear here with the reference to paste into your CSV."
        />
      )}
    </Card>
  );
}

/**
 * WF-042 Bulk Product Upload (D-10, FF_PRODUCT_CSV_IMPORT; PRD-12..15, UPL-01/02). Owner and Manager
 * (supplier.products.manage). Template per category → upload → server validation with row errors → import the
 * valid rows. PRD-14 creates each valid row and submits it to Pending Review (BR-PRD-18).
 */
export function ProductImport({ workspaceKey }: { workspaceKey: string | null }) {
  const toast = useToast();
  const [categories, setCategories] = useState<{ value: string; label: string }[] | null>(null);
  const [catError, setCatError] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [categoryErr, setCategoryErr] = useState<string | null>(null);
  const [result, setResult] = useState<ImportData | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [uploadKey, setUploadKey] = useState(0);
  const resultsRef = useRef<HTMLHeadingElement>(null);

  const [catTick, setCatTick] = useState(0);
  useEffect(() => {
    void getCategoryTree().then((r) => {
      if (r.ok) setCategories(categoryOptions(r.data.items));
      setCatError(!r.ok);
    });
  }, [catTick]);
  const loadCategories = () => setCatTick((t) => t + 1);
  useEffect(() => {
    if (result) resultsRef.current?.focus();
  }, [result]);

  const [imagesUploaded, setImagesUploaded] = useState(false);
  const markImagesUploaded = useCallback(() => setImagesUploaded(true), []);
  const step =
    result?.status === "committed" ? 4 : result ? 3 : categoryId ? (imagesUploaded ? 2 : 1) : 0;

  const reset = () => {
    setResult(null);
    setFileName(null);
    setFailure(null);
    setUploadKey((k) => k + 1);
    // A11Y-04: Replace / Cancel / Import Another File unmount with the result; focus the new file picker.
    focusAfter(() => pickShown('[data-testid="import-upload"] button', 0, "h1"));
  };

  const downloadErrors = () => {
    if (!result) return;
    const lines = [
      ["row", "product", "field", "severity", "issue"],
      ...result.errors.map((e) => [e.row, e.product ?? "", e.field ?? "", "error", e.message]),
      ...(result.warnings ?? []).map((e) => [e.row, e.product ?? "", e.field ?? "", "warning", e.message]),
    ];
    const blob = new Blob([`${lines.map((l) => l.map(csvCell).join(",")).join("\r\n")}\r\n`], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "tenzen-import-errors.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const commit = async () => {
    if (!result) return;
    const r = await commitProductImport(result.id);
    if (!r.ok) {
      if (r.status === 401) setExpired(true);
      throw new Error(describeFailure(r, "import these products"));
    }
    setResult(r.data);
    toast.toast({
      tone: "success",
      title: `${r.data.createdProductIds.length} products submitted for review`,
      description: "Our moderators review each one before it goes live.",
    });
  };

  const fileErrors = result?.errors.filter((e) => e.row === 0) ?? [];
  const rowErrors = result?.errors.filter((e) => e.row > 0) ?? [];
  const warnings = result?.warnings ?? [];

  return (
    <div className="flex flex-col gap-6" data-testid="product-import">
      <header className="flex flex-col gap-2">
        <h1 className="t-h1 text-ink">Bulk Product Upload</h1>
        <p className="t-body text-ink-muted">
          Import up to 500 products from a CSV file. Imported products start as Pending Review.
        </p>
        <Stepper steps={STEPS} current={step} />
      </header>
      {expired ? <SessionExpired next="/supplier/products/import" /> : null}

      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Category and Template</h2>
            {catError ? (
              <InlineAlert
                tone="error"
                action={
                  <Button size="sm" variant="secondary" onClick={loadCategories}>
                    Try Again
                  </Button>
                }
              >
                We couldn&apos;t load the categories.
              </InlineAlert>
            ) : null}
            <FormField
              label="Category for these products"
              required
              hint="Every row is imported into this category; its specification columns are in the template."
              error={categoryErr ?? undefined}
            >
              <Select
                name="importCategory"
                placeholder={categories ? "Pick a category" : "Loading categories"}
                options={categories ?? []}
                value={categoryId || undefined}
                disabled={!categories || (result !== null && result.status !== "failed")}
                onValueChange={(v) => {
                  setCategoryId(v);
                  setCategoryErr(null);
                }}
              />
            </FormField>
            <div>
              {categoryId ? (
                <Button asChild variant="secondary" iconLeft={<Download aria-hidden="true" size={16} />}>
                  <a href={importTemplateUrl(categoryId)} download data-testid="import-template">
                    Download CSV Template
                  </a>
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  iconLeft={<Download aria-hidden="true" size={16} />}
                  disabledReason="Pick a category first."
                >
                  Download CSV Template
                </Button>
              )}
            </div>
          </Card>

          {result?.status !== "committed" ? (
            <ImageReferences workspaceKey={workspaceKey} onUploaded={markImagesUploaded} />
          ) : null}

          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Upload CSV</h2>
            {result && result.status !== "failed" ? (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-line p-3" data-testid="import-file">
                <FileSpreadsheet aria-hidden="true" size={24} className="text-ink-muted" />
                <div className="min-w-0 flex-1">
                  {/* UX-27: one line with an ellipsis (it broke as "products. / csv" at 375 px). */}
                  <p className="t-body-strong truncate text-ink" title={fileName ?? undefined}>
                    {fileName}
                  </p>
                  <p className="t-small text-ink-muted">{qty(result.rowsTotal)} rows</p>
                </div>
                <Badge tone="success">Uploaded</Badge>
                {result.status === "ready" ? (
                  <Button variant="secondary" size="sm" onClick={reset}>
                    Replace
                  </Button>
                ) : null}
              </div>
            ) : (
              <div data-testid="import-upload">
                <FileUpload
                  key={uploadKey}
                  label="CSV file"
                  multiple={false}
                  rules={[CSV_RULE]}
                  disabled={!categoryId}
                  onUpload={async (file, uctx) => {
                    setFailure(null);
                    if (!categoryId) {
                      setCategoryErr("Pick a category first.");
                      throw new UploadError("Pick a category first.", null);
                    }
                    const csv = new File([file], file.name, { type: "text/csv" });
                    const uploadId = await uploadFile(csv, "product_import_csv", uctx, workspaceKey);
                    const r = await createProductImport({ uploadId, categoryId });
                    if (!r.ok) {
                      if (r.status === 401) setExpired(true);
                      const msg =
                        r.status === 422 && r.issues[0] ? r.issues[0].message : describeFailure(r, "check this file");
                      setFailure(msg);
                      throw new UploadError(msg, r);
                    }
                    setFileName(file.name);
                    setResult(r.data);
                    return { id: uploadId };
                  }}
                />
                {!categoryId ? <p className="t-small mt-2 text-ink-muted">Pick a category to upload a file.</p> : null}
              </div>
            )}
            {failure ? (
              <div data-testid="import-failure">
                <InlineAlert tone="error">{failure}</InlineAlert>
              </div>
            ) : null}
          </Card>

          {result ? (
            <Card className="flex flex-col gap-4" data-testid="import-results" data-status={result.status}>
              <h2 ref={resultsRef} tabIndex={-1} className="t-h3 text-ink outline-none">
                {result.status === "committed" ? "Import Complete" : "Validation Results"}
              </h2>
              {result.status === "committed" ? (
                <>
                  <InlineAlert tone="success" title={`${result.createdProductIds.length} products submitted for review`}>
                    Each one is now Pending Review. Rows with errors were skipped.
                  </InlineAlert>
                  <ul className="flex flex-wrap gap-2" aria-label="Imported products" data-testid="import-created">
                    {result.createdProductIds.map((pid) => (
                      <li key={pid}>
                        <Link
                          href={`/supplier/products/${encodeURIComponent(pid)}`}
                          className="rounded-sm underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                        >
                          <RecordId id={pid} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    <Button asChild variant="primary">
                      <Link href="/supplier/products?status=pending_review">View Pending Review</Link>
                    </Button>
                    <Button variant="secondary" onClick={reset}>
                      Import Another File
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
                    <Stat label="Valid Rows" value={result.rowsValid} icon={<CircleCheckBig size={20} />} testId="import-valid" />
                    <Stat label="Rows with Errors" value={result.rowsInvalid} icon={<CircleX size={20} />} testId="import-invalid" />
                    <Stat label="Rows in File" value={result.rowsTotal} icon={<CircleAlert size={20} />} testId="import-total" />
                  </div>
                  {fileErrors.map((e, i) => (
                    <InlineAlert key={i} tone="error" title="The file can't be imported">
                      {e.message}
                    </InlineAlert>
                  ))}
                  {warnings.length ? (
                    <div data-testid="import-warnings">
                      <InlineAlert tone="warning" title={`${qty(warnings.length)} ${warnings.length === 1 ? "warning" : "warnings"}`}>
                        <ul className="flex list-disc flex-col gap-1 pl-5">
                          {warnings.map((w, i) => (
                            <li key={`${w.row}-${w.field}-${i}`} data-testid="import-warning">
                              {w.row > 0 ? <span className="t-body-strong">{rowLabel(w)}: </span> : null}
                              {w.field ? <span className="t-mono-id">{w.field}</span> : null}
                              {w.field ? " · " : null}
                              {w.message}
                            </li>
                          ))}
                        </ul>
                      </InlineAlert>
                    </div>
                  ) : null}
                  {rowErrors.length ? (
                    // UX-22: below 512 px of its own width the table stacks into one card per row (product and
                    // severity first, then row, column and issue), so nothing is clipped at 375 or 768.
                    <div
                      className="@container relative overflow-x-auto rounded-sm focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      tabIndex={0}
                      role="region"
                      aria-label="Rows with errors"
                    >
                      <table className="w-full border-collapse text-left @lg:min-w-[480px]" data-testid="import-errors">
                        <caption className="sr-only">Rows with errors</caption>
                        <thead className="bg-slate-teal-25 @max-lg:sr-only">
                          <tr>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Row</th>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Product</th>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Column</th>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Issue</th>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Severity</th>
                          </tr>
                        </thead>
                        <tbody className="@max-lg:flex @max-lg:flex-col @max-lg:gap-2">
                          {rowErrors.map((e, i) => (
                            <tr
                              key={`${e.row}-${e.field}-${i}`}
                              className="border-t border-line @max-lg:grid @max-lg:grid-cols-[minmax(0,1fr)_auto] @max-lg:items-start @max-lg:gap-x-3 @max-lg:gap-y-1 @max-lg:rounded-md @max-lg:border @max-lg:p-3"
                              data-testid="import-error-row"
                            >
                              <td className="t-body px-3 py-2 text-ink tabular-nums @max-lg:order-3 @max-lg:col-span-2 @max-lg:p-0">
                                <span className="t-small text-ink-muted @lg:hidden">Row </span>
                                {e.row}
                              </td>
                              <td
                                className="t-body px-3 py-2 text-ink @max-lg:order-1 @max-lg:p-0 @max-lg:font-semibold"
                                data-testid="import-error-product"
                              >
                                {e.product ? e.product : <span className="text-ink-muted">No name</span>}
                              </td>
                              <td className="t-mono-id px-3 py-2 text-ink @max-lg:order-4 @max-lg:col-span-2 @max-lg:p-0">
                                <span className="t-small font-sans text-ink-muted @lg:hidden">Column </span>
                                {e.field}
                              </td>
                              <td className="t-body px-3 py-2 text-ink @max-lg:order-5 @max-lg:col-span-2 @max-lg:p-0">
                                {e.message}
                              </td>
                              <td className="px-3 py-2 @max-lg:order-2 @max-lg:p-0">
                                <Badge tone="error">Error</Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : result.status === "ready" ? (
                    <InlineAlert tone="success">Every row passed validation.</InlineAlert>
                  ) : null}
                  <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 @2xl:flex-row @2xl:flex-wrap @2xl:items-center">
                    <Button variant="ghost" onClick={reset}>
                      Cancel
                    </Button>
                    <div className="flex flex-col-reverse gap-2 @2xl:ml-auto @2xl:flex-row @2xl:flex-wrap @2xl:justify-end">
                      {result.errors.length ? (
                        <Button variant="secondary" iconLeft={<Download aria-hidden="true" size={16} />} onClick={downloadErrors}>
                          Download Error Report
                        </Button>
                      ) : null}
                      {result.status === "ready" && result.rowsValid > 0 ? (
                        <Button variant="primary" onClick={() => setConfirm(true)} data-testid="import-commit">
                          Import {qty(result.rowsValid)} Valid {result.rowsValid === 1 ? "Row" : "Rows"}
                        </Button>
                      ) : (
                        <Button variant="primary" onClick={reset}>
                          Upload a Corrected File
                        </Button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </Card>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4" aria-label="Import help">
          <Card className="flex flex-col gap-2">
            <h2 className="t-body-strong text-ink">How the file works</h2>
            <ul className="t-small flex list-disc flex-col gap-1 pl-5 text-ink-muted">
              <li>Start from the template: its header row lists every column for the category.</li>
              <li>
                <span className="t-mono-id">name</span> is required on every row. Prices are in the currency column
                (USD or BDT), for example 1.65.
              </li>
              <li>Separate list values (keywords, markets, incoterms) with semicolons.</li>
              <li>Rows with errors are skipped; fix them and upload again.</li>
              <li>
                Put at least 3 image references in <span className="t-mono-id">images</span>, separated by
                semicolons. Get them from &ldquo;Upload product images&rdquo;: upload a product&apos;s photos, then use
                Copy All for One Row. A reference is an upload id or its /api/v1/files/ link, and each image can be used
                on one row only.
              </li>
              <li>Each row must be complete enough to submit for review (description, price, MOQ, unit, lead time and the category&apos;s required specifications).</li>
            </ul>
          </Card>
        </aside>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Import ${result?.rowsValid ?? 0} products?`}
        description="Each valid row becomes a product submitted for review. Rows with errors are skipped."
        confirmLabel="Import Products"
        onConfirm={commit}
      />
    </div>
  );
}
