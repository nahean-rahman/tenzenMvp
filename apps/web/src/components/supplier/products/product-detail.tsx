"use client";
import { Eye, FileText, MessageSquare, Pencil, Scale, Wrench } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { formatMoney } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  InlineAlert,
  RecordId,
  StatusBadge,
  StatusTimeline,
  sanitiseRichTextHtml,
  type TimelineEntry,
} from "@tenzen/ui";
import {
  getCategory,
  getProduct,
  getProductHistory,
  type CategoryAttribute,
  type Product,
  type ProductHistoryItem,
} from "../api";
import { productFieldLabel } from "@/lib/product-field-labels";
import { LoadFailure, PageSkeleton, useResource } from "../states";
import { ACTION_LABELS, ProductNotFound, useProductActions, type RowAction } from "./actions";
import { DOC_KIND_LABELS, PRICE_TYPE_LABELS, historyLabel, priceRange, qty, reasonLabel } from "./copy";
import { fieldLabel, submitErrors, valuesFromProduct } from "./product-form-model";

const STATUS_LINE: Record<Product["status"], string> = {
  draft: "Draft · not visible to buyers",
  pending_review: "Waiting for moderation",
  approved: "Live in marketplace",
  rejected: "Rejected by moderation",
  changes_requested: "Moderation asked for changes",
  archived: "Archived · not visible to buyers",
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body text-ink">{children}</dd>
    </div>
  );
}

function Stat({ label, value, icon, testId }: { label: string; value: number; icon: ReactNode; testId: string }) {
  return (
    <Card className="flex items-center gap-3" data-testid={testId}>
      <span
        aria-hidden="true"
        className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
      >
        {icon}
      </span>
      <div>
        <p className="t-small text-ink-muted">{label}</p>
        <p className="t-h2 text-ink tabular-nums">{qty(value)}</p>
      </div>
    </Card>
  );
}

const attrText = (v: unknown, unit?: string | null): string =>
  Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : `${String(v)}${unit ? ` ${unit}` : ""}`;

/**
 * WF-039 Product Detail (Supplier View): PRD-03 detail with the moderation outcome, PRD-10 history and the actions
 * the server allows for this role and status (allowedActions). Orders and saves per product are not in the API yet.
 */
export function ProductDetail({ productId, appealsEnabled }: { productId: string; appealsEnabled: boolean }) {
  const router = useRouter();
  const product = useResource(() => getProduct(productId));
  const history = useResource(() => getProductHistory(productId));
  const [attrs, setAttrs] = useState<CategoryAttribute[]>([]);
  const catId = product.res.state === "ready" ? product.res.data.category.id : null;
  useEffect(() => {
    if (!catId) return;
    void getCategory(catId).then((r) => r.ok && setAttrs(r.data.attributes));
  }, [catId]);

  const { run, busy, dialog } = useProductActions((action) => {
    if (action === "delete") router.push("/supplier/products");
    else if (action !== "duplicate") {
      void product.reload({ quiet: true });
      void history.reload({ quiet: true });
    }
  });

  if (product.res.state === "loading") return <PageSkeleton label="Loading the product" cards={3} />;
  if (product.res.state === "error") {
    const f = product.res.failure;
    if (f.status === 404) return <ProductNotFound />;
    return (
      <LoadFailure
        failure={f}
        onRetry={() => void product.reload()}
        resource={f.status === 404 ? "this product" : "the product"}
        next={`/supplier/products/${productId}`}
        exit={{ href: "/supplier/products", label: "Go to Products" }}
      />
    );
  }
  const p = product.res.data;
  const allowed = new Set(p.allowedActions);
  const rev = p.pendingRevision;
  const attrName = new Map(attrs.map((a) => [a.key, a]));
  const timeline: TimelineEntry[] =
    history.res.state === "ready"
      ? history.res.data.items.map((h: ProductHistoryItem, i) => ({
          id: `${h.at}-${i}`,
          action: historyLabel(h.type),
          actor: h.actor.name,
          at: h.at,
          ...(h.note || h.reasonCode
            ? { note: [reasonLabel(h.reasonCode), h.note].filter(Boolean).join(" · ") }
            : {}),
          current: i === 0,
        }))
      : [];
  const pageActions = (["submit", "duplicate", "archive", "unarchive", "delete"] as RowAction[]).filter((a) =>
    allowed.has(a),
  );
  // The submit rules the server enforces (PRD-05) checked up front, so Submit is disabled with the reason instead of
  // failing after the click (UX-6). The top-level category only matters for the form's picker, not for these rules.
  const missing = allowed.has("submit")
    ? [...new Set(Object.keys(submitErrors(valuesFromProduct(p, () => ""), attrs)).map((k) => fieldLabel(k, attrs)))]
    : [];
  const fixFlow = p.status === "rejected" || p.status === "changes_requested";
  // One primary (orange) action per view (spec 02): Submit when the listing is ready, otherwise Edit / Fix and
  // Resubmit.
  const submitPrimary = allowed.has("submit") && missing.length === 0 && !fixFlow;

  return (
    <div className="flex flex-col gap-6" data-testid="product-detail" data-status={p.status}>
      <Breadcrumbs
        linkComponent={Link}
        items={[{ label: "Products", href: "/supplier/products" }, { label: p.name }]}
      />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="t-h1 break-words text-ink">{p.name}</h1>
          <p className="t-body flex flex-wrap items-center gap-2 text-ink-muted">
            <RecordId id={p.id} />
            <span aria-hidden="true">·</span>
            <span>{STATUS_LINE[p.status]}</span>
            <StatusBadge domain="product" status={p.status} />
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {allowed.has("edit") ? (
            <Button
              asChild
              variant={submitPrimary ? "outline" : "primary"}
              iconLeft={fixFlow ? <Wrench aria-hidden="true" size={16} /> : <Pencil aria-hidden="true" size={16} />}
            >
              <Link href={`/supplier/products/${encodeURIComponent(p.id)}/edit`} data-testid="product-edit">
                {fixFlow ? "Fix and Resubmit" : "Edit Product"}
              </Link>
            </Button>
          ) : null}
        </div>
      </header>

      {p.status === "pending_review" ? (
        <InlineAlert tone="info" title="Waiting for moderation">
          Moderation usually decides within 24 hours. You can&apos;t edit the product until then.
        </InlineAlert>
      ) : null}
      {p.status === "approved" && rev ? (
        <div data-testid="product-revision">
          <InlineAlert
            tone={rev.status === "rejected" || rev.status === "changes_requested" ? "warning" : "info"}
            title={
              rev.status === "pending_review"
                ? "Your changes are waiting for review"
                : rev.status === "draft"
                  ? "You have changes that aren't submitted yet"
                  : "Moderation sent your changes back"
            }
          >
            Buyers keep seeing the live version until the changes are approved.
          </InlineAlert>
        </div>
      ) : null}

      {p.moderation && (p.status === "rejected" || p.status === "changes_requested") ? (
        <Card className="flex flex-col gap-3 border-error-strong" data-testid="product-moderation">
          <h2 className="t-h3 text-ink">Moderation Decision</h2>
          <p className="t-body text-ink">
            <span className="t-body-strong">
              {reasonLabel(p.moderation.reasonCode) ??
                (p.status === "rejected" ? "Rejected" : "Changes requested")}
            </span>
          </p>
          {p.moderation.note ? <p className="t-body text-ink-muted">{p.moderation.note}</p> : null}
          {p.moderation.fieldComments && Object.keys(p.moderation.fieldComments).length ? (
            <ul className="t-body list-disc pl-5 text-ink">
              {Object.entries(p.moderation.fieldComments).map(([k, v]) => (
                <li key={k}>
                  <span className="t-body-strong">{productFieldLabel(k)}:</span> {v}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {/* Fix and Resubmit is the page's primary action in the header; the card only adds the appeal. */}
            {appealsEnabled && allowed.has("appeal") ? (
              <Button asChild variant="outline" iconLeft={<Scale aria-hidden="true" size={16} />}>
                <Link
                  href={`/supplier/products/${encodeURIComponent(p.id)}/appeal`}
                  data-testid="product-appeal-link"
                >
                  Appeal the Decision
                </Link>
              </Button>
            ) : null}
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
        <Stat label="Views (30d)" value={p.stats.views30d} icon={<Eye size={20} />} testId="product-stat-views" />
        <Stat
          label="Inquiries (30d)"
          value={p.stats.inquiries30d}
          icon={<MessageSquare size={20} />}
          testId="product-stat-inquiries"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Listing</h2>
            {p.images.length ? (
              <ul className="grid grid-cols-2 gap-3 @2xl:grid-cols-4" aria-label="Product images">
                {p.images.map((im, i) => (
                  <li key={im.uploadId}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- served by the app's file route */}
                    <img
                      src={im.url}
                      alt={im.alt ?? `${p.name}, image ${i + 1}`}
                      className="aspect-square w-full rounded-md border border-line object-cover"
                    />
                  </li>
                ))}
              </ul>
            ) : (
              // UX-25: the "add 3" hint only where the supplier is about to (re)submit; elsewhere it would be wrong.
              <p className="t-body text-ink-muted" data-testid="product-images-empty">
                {p.status === "draft" || p.status === "changes_requested" || p.status === "rejected"
                  ? "No images yet. Add at least 3 before submitting."
                  : "No images on this listing."}
              </p>
            )}
            <dl className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @3xl:grid-cols-3">
              <Fact label="Category">{p.category.path.join(" › ") || p.category.name}</Fact>
              <Fact label="HS Code">{p.hsCode ?? "Not set"}</Fact>
              <Fact label="MOQ">{p.moq ? `${qty(p.moq)} ${p.unit ?? ""}`.trim() : "Not set"}</Fact>
              <Fact label="Lead Time">{p.leadTimeDays ? `${p.leadTimeDays} days` : "Not set"}</Fact>
              <Fact label="Port of Loading">{p.portOfLoading ?? "Not set"}</Fact>
              <Fact label="Available Quantity">
                {p.availableQty !== null ? qty(p.availableQty) : "Made to order"}
              </Fact>
              <Fact label="Supply Ability / Month">
                {p.monthlyCapacity !== null ? qty(p.monthlyCapacity) : "Not set"}
              </Fact>
              <Fact label="Incoterms">{p.incoterms.length ? p.incoterms.join(", ") : "Not set"}</Fact>
              <Fact label="Price">
                {priceRange(p.priceMin, p.priceMax) ?? "Not set"}
                {p.priceType ? (
                  <span className="t-small block text-ink-muted">{PRICE_TYPE_LABELS[p.priceType]}</span>
                ) : null}
              </Fact>
            </dl>
            {p.priceType === "tiered" && p.priceTiers.length ? (
              <table className="w-full border-collapse text-left" data-testid="product-tiers">
                <caption className="t-body-strong pb-2 text-left text-ink">Price Tiers</caption>
                <thead>
                  <tr className="border-b border-line">
                    <th scope="col" className="t-label-caps py-2 text-ink-muted">
                      Quantity
                    </th>
                    <th scope="col" className="t-label-caps py-2 text-ink-muted">
                      Unit Price
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {p.priceTiers.map((t, i) => {
                    const nextMin = p.priceTiers[i + 1]?.minQty;
                    return (
                      <tr key={t.minQty} className="border-b border-line">
                        <td className="t-body py-2 text-ink tabular-nums">
                          {nextMin ? `${qty(t.minQty)} – ${qty(nextMin - 1)}` : `${qty(t.minQty)}+`}
                        </td>
                        <td className="t-body py-2 text-ink tabular-nums">{formatMoney(t.unitPrice)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
            {p.description ? (
              <div className="flex flex-col gap-1">
                <h3 className="t-body-strong text-ink">Description</h3>
                <div
                  className="t-body text-ink [&_a]:text-brand-orange-ink [&_a]:underline [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-6"
                  // Sanitised on the server (R2-02) and again here before rendering.
                  dangerouslySetInnerHTML={{ __html: sanitiseRichTextHtml(p.description) }}
                />
              </div>
            ) : null}
          </Card>

          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Specifications</h2>
            {Object.keys(p.attributes).length || p.customSpecs.length || p.materials ? (
              <dl className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
                {Object.entries(p.attributes).map(([k, v]) => (
                  <Fact key={k} label={attrName.get(k)?.name ?? k}>
                    {attrText(v, attrName.get(k)?.unit)}
                  </Fact>
                ))}
                {p.customSpecs.map((c) => (
                  <Fact key={`c-${c.name}`} label={c.name}>
                    {c.value}
                  </Fact>
                ))}
                {p.materials ? <Fact label="Materials">{p.materials}</Fact> : null}
                {p.certifications.length ? (
                  <Fact label="Certifications">{p.certifications.join(", ")}</Fact>
                ) : null}
              </dl>
            ) : (
              <p className="t-body text-ink-muted">No specifications yet.</p>
            )}
            {p.documents.length ? (
              <div className="flex flex-col gap-2">
                <h3 className="t-body-strong text-ink">Documents</h3>
                <ul className="flex flex-col gap-2">
                  {p.documents.map((d) => (
                    <li key={d.uploadId} className="flex items-center gap-2">
                      <FileText aria-hidden="true" size={16} className="text-ink-muted" />
                      <a
                        href={d.contentUrl}
                        className="t-body rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      >
                        {d.title}
                      </a>
                      <span className="t-small text-ink-muted">{DOC_KIND_LABELS[d.kind]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4" data-testid="product-history">
            <h2 className="t-h3 text-ink">Moderation History</h2>
            <StatusTimeline
              label="Moderation history"
              entries={timeline}
              loading={history.res.state === "loading"}
              {...(history.res.state === "error"
                ? { error: "We couldn't load the history.", onRetry: () => void history.reload() }
                : {})}
              emptyDescription="Submissions and moderation decisions will appear here."
            />
          </Card>
          {pageActions.length ? (
            <Card className="flex flex-col gap-3" data-testid="product-actions">
              <h2 className="t-h3 text-ink">Actions</h2>
              <div className="flex flex-col gap-2">
                {pageActions.map((a) => {
                  const blocked = a === "submit" && missing.length > 0;
                  return (
                    <div key={a} className="flex flex-col gap-1">
                      <Button
                        variant={a === "submit" && submitPrimary ? "primary" : "outline"}
                        className={a === "delete" || a === "archive" ? "text-error-strong" : undefined}
                        fullWidth
                        {...(blocked ? { disabledReason: `Complete ${missing.join(", ")} first.` } : {})}
                        loading={busy === `${a}:${p.id}`}
                        onClick={() => void run(a, p)}
                        data-testid={a === "submit" ? "product-submit" : undefined}
                      >
                        {a === "submit" && p.status === "approved" ? "Submit Changes for Review" : ACTION_LABELS[a]}
                      </Button>
                      {blocked ? (
                        <p className="t-small text-ink-muted" data-testid="product-submit-blocked">
                          Complete before submitting: {missing.join(", ")}.
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
      {dialog}
    </div>
  );
}
