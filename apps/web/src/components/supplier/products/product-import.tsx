"use client";
import { CircleAlert, CircleCheckBig, CircleX, Download, FileSpreadsheet } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  FileUpload,
  FormField,
  InlineAlert,
  MB,
  RecordId,
  Select,
  Stepper,
  useToast,
  type FileRule,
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
const STEPS = [
  { id: "template", label: "Download Template" },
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

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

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

  const step = result?.status === "committed" ? 3 : result ? 2 : categoryId ? 1 : 0;

  const reset = () => {
    setResult(null);
    setFileName(null);
    setFailure(null);
    setUploadKey((k) => k + 1);
  };

  const downloadErrors = () => {
    if (!result) return;
    const lines = [["row", "field", "issue"], ...result.errors.map((e) => [e.row, e.field, e.message])];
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Upload</h2>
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

            {result && result.status !== "failed" ? (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-line p-3" data-testid="import-file">
                <FileSpreadsheet aria-hidden="true" size={24} className="text-ink-muted" />
                <div className="min-w-0 flex-1">
                  <p className="t-body-strong break-all text-ink">{fileName}</p>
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
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <Stat label="Valid Rows" value={result.rowsValid} icon={<CircleCheckBig size={20} />} testId="import-valid" />
                    <Stat label="Rows with Errors" value={result.rowsInvalid} icon={<CircleX size={20} />} testId="import-invalid" />
                    <Stat label="Rows in File" value={result.rowsTotal} icon={<CircleAlert size={20} />} testId="import-total" />
                  </div>
                  {fileErrors.map((e, i) => (
                    <InlineAlert key={i} tone="error" title="The file can't be imported">
                      {e.message}
                    </InlineAlert>
                  ))}
                  {rowErrors.length ? (
                    <div
                      className="relative overflow-x-auto rounded-sm focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      tabIndex={0}
                      role="region"
                      aria-label="Rows with errors"
                    >
                      <table className="w-full min-w-[480px] border-collapse text-left" data-testid="import-errors">
                        <caption className="sr-only">Rows with errors</caption>
                        <thead className="bg-slate-teal-25">
                          <tr>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Row</th>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Column</th>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Issue</th>
                            <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">Severity</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rowErrors.map((e, i) => (
                            <tr key={`${e.row}-${e.field}-${i}`} className="border-t border-line" data-testid="import-error-row">
                              <td className="t-body px-3 py-2 text-ink tabular-nums">{e.row}</td>
                              <td className="t-mono-id px-3 py-2 text-ink">{e.field}</td>
                              <td className="t-body px-3 py-2 text-ink">{e.message}</td>
                              <td className="px-3 py-2">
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
                  <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 md:flex-row md:items-center">
                    <Button variant="ghost" onClick={reset}>
                      Cancel
                    </Button>
                    <div className="flex flex-col-reverse gap-2 md:ml-auto md:flex-row">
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
                List at least 3 image upload ids in <span className="t-mono-id">images</span>, separated by
                semicolons. Each row must be complete enough to submit for review.
              </li>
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
