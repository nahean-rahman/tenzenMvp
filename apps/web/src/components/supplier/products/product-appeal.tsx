"use client";
import { CircleCheck, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { appealCreateSchema } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  DOCUMENT_RULE,
  DateText,
  FileUpload,
  FormField,
  IMAGE_RULE,
  InlineAlert,
  RecordId,
  Select,
  StatusBadge,
  StatusTimeline,
  Stepper,
  Textarea,
  type TimelineEntry,
} from "@tenzen/ui";
import {
  createAppeal,
  getProduct,
  getProductHistory,
  uploadFile,
  type ModerationAppeal,
} from "../api";
import { LoadFailure, PageSkeleton, SessionExpired, useResource } from "../states";
import { ProductNotFound, productFailure } from "./actions";
import { historyLabel, reasonLabel } from "./copy";

const STEPS = [
  { id: "reason", label: "Review Reason" },
  { id: "act", label: "Fix or Appeal" },
  { id: "rereview", label: "Re-review" },
];

/**
 * WF-043 Moderation & Appeal (D-10, FF_MODERATION_APPEALS; PRD-03, PRD-10, PRD-16, UPL-01/02). The supplier reads why a
 * listing was rejected, then fixes it (WF-041) or appeals with a statement and up to 5 supporting files. An appeal
 * moves the product back to Pending Review as "Appeal submitted" (BR-PRD-19, decision target 2 business days).
 */
export function ProductAppeal({ productId, workspaceKey }: { productId: string; workspaceKey: string | null }) {
  const product = useResource(() => getProduct(productId));
  const history = useResource(() => getProductHistory(productId));
  const [choice, setChoice] = useState<"appeal" | "fix">("appeal");
  const [message, setMessage] = useState("");
  const [msgError, setMsgError] = useState<string | null>(null);
  const [uploads, setUploads] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [done, setDone] = useState<ModerationAppeal | null>(null);
  const msgRef = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  if (product.res.state === "loading") return <PageSkeleton label="Loading the moderation decision" cards={2} />;
  if (product.res.state === "error") {
    if (product.res.failure.status === 404) return <ProductNotFound />;
    return (
      <LoadFailure
        failure={product.res.failure}
        onRetry={() => void product.reload()}
        resource={product.res.failure.status === 404 ? "this product" : "the moderation decision"}
        next={`/supplier/products/${productId}/appeal`}
        exit={{ href: "/supplier/products", label: "Go to Products" }}
      />
    );
  }
  const p = product.res.data;
  const canAppeal = p.allowedActions.includes("appeal");
  const canEdit = p.allowedActions.includes("edit");
  const timeline: TimelineEntry[] =
    history.res.state === "ready"
      ? // Newest first, as on WF-039 (the API returns newest first) (UX-15).
        history.res.data.items.map((h, i) => ({
          id: `${h.at}-${i}`,
          action: historyLabel(h.type),
          actor: h.actor.name,
          at: h.at,
          ...(h.note || h.reasonCode ? { note: [reasonLabel(h.reasonCode), h.note].filter(Boolean).join(" · ") } : {}),
          current: i === 0,
        }))
      : [];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const parsed = appealCreateSchema.safeParse({ message: message.trim(), ...(uploads.length ? { uploadIds: uploads } : {}) });
    if (!parsed.success) {
      setMsgError(
        message.trim().length < 10
          ? "Explain the appeal in at least 10 characters."
          : "Use at most 4,000 characters.",
      );
      msgRef.current?.focus();
      return;
    }
    setMsgError(null);
    setBusy(true);
    const r = await createAppeal(p.id, parsed.data);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 401) return setExpired(true);
      if (r.status === 409 && r.reason === "appeal_open") return setFailure("An appeal for this product is already open.");
      if (r.status === 422 && r.issues[0]?.path === "message") {
        setMsgError(r.issues[0].message);
        msgRef.current?.focus();
        return;
      }
      return setFailure(productFailure(r, "submit the appeal"));
    }
    setDone(r.data);
    void product.reload({ quiet: true });
    void history.reload({ quiet: true });
  };

  return (
    <div className="flex flex-col gap-6" data-testid="product-appeal">
      <Breadcrumbs
        linkComponent={Link}
        items={[
          { label: "Products", href: "/supplier/products" },
          { label: p.name, href: `/supplier/products/${encodeURIComponent(p.id)}` },
          { label: "Moderation & Appeal" },
        ]}
      />
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">Moderation & Appeal</h1>
        <p className="t-body text-ink-muted">Review why a listing was rejected and fix or appeal it.</p>
      </header>
      {expired ? <SessionExpired next={`/supplier/products/${p.id}/appeal`} /> : null}

      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-3" data-testid="appeal-decision">
            <h2 className="t-h3 text-ink">Moderation Decision</h2>
            <p className="t-body flex flex-wrap items-center gap-2 text-ink">
              <StatusBadge domain="product" status={p.status} />
              <RecordId id={p.id} />
              <span aria-hidden="true">·</span>
              <span>{p.name}</span>
            </p>
            {p.moderation ? (
              <div className="flex gap-3 rounded-md border border-line bg-error-tint p-3">
                <ShieldAlert aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-error-strong" />
                <div className="flex flex-col gap-1">
                  <p className="t-body-strong text-ink">
                    {p.moderation.decision === "rejected" ? "Rejection reason" : "Moderation decision"} — Tenzen
                    moderation (<DateText value={p.moderation.decidedAt} />)
                  </p>
                  {reasonLabel(p.moderation.reasonCode) ? (
                    <p className="t-body text-ink" data-testid="appeal-reason">
                      {reasonLabel(p.moderation.reasonCode)}
                    </p>
                  ) : null}
                  {p.moderation.note ? <p className="t-body text-ink-muted">{p.moderation.note}</p> : null}
                </div>
              </div>
            ) : (
              <p className="t-body text-ink-muted">There is no moderation decision on this product yet.</p>
            )}
          </Card>

          {done ? (
            <Card className="flex flex-col gap-3" data-testid="appeal-done">
              <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-lg bg-success-strong-tint text-success-strong">
                <CircleCheck size={24} />
              </span>
              <h2 ref={doneRef} tabIndex={-1} className="t-h3 text-ink outline-none">
                Appeal submitted
              </h2>
              <p className="t-body text-ink-muted">
                {p.name} is back in the moderation queue as an appeal. A moderator who didn&apos;t make the first
                decision reviews it, usually within 2 business days. We&apos;ll notify you of the outcome.
              </p>
              <div>
                <Button asChild variant="primary">
                  <Link href={`/supplier/products/${encodeURIComponent(p.id)}`}>View Product</Link>
                </Button>
              </div>
            </Card>
          ) : canAppeal || (p.status === "rejected" && canEdit) ? (
            <Card className="flex flex-col gap-4">
              <h2 className="t-h3 text-ink">Appeal</h2>
              <Stepper steps={STEPS} current={1} />
              <FormField label="What do you want to do?">
                <Select
                  name="appealChoice"
                  options={[
                    { value: "fix", label: "Fix the listing and resubmit" },
                    ...(canAppeal ? [{ value: "appeal", label: "Appeal the decision" }] : []),
                  ]}
                  value={canAppeal ? choice : "fix"}
                  onValueChange={(v) => setChoice(v as "appeal" | "fix")}
                />
              </FormField>
              {choice === "fix" || !canAppeal ? (
                <div className="flex flex-col gap-3">
                  <p className="t-body text-ink-muted">
                    Change what moderation flagged, then submit the listing again. It goes back to review.
                  </p>
                  <div>
                    <Button asChild variant="primary">
                      <Link href={`/supplier/products/${encodeURIComponent(p.id)}/edit`}>Edit Listing</Link>
                    </Button>
                  </div>
                </div>
              ) : (
                <form noValidate onSubmit={submit} className="flex flex-col gap-4" data-testid="appeal-form">
                  {failure ? (
                    <div data-testid="appeal-error">
                      <InlineAlert tone="error">{failure}</InlineAlert>
                    </div>
                  ) : null}
                  <FormField
                    label="Appeal statement"
                    required
                    hint="Explain why the decision should change. 10 to 4,000 characters."
                    error={msgError ?? undefined}
                  >
                    <Textarea
                      ref={msgRef}
                      rows={5}
                      maxLength={4000}
                      showCount
                      value={message}
                      onChange={(e) => {
                        setMessage(e.target.value);
                        if (msgError) setMsgError(null);
                      }}
                      data-testid="appeal-message"
                    />
                  </FormField>
                  <div className="flex flex-col gap-2">
                    <p className="t-body-strong text-ink">
                      Supporting documents <span className="font-normal text-ink-muted">(optional)</span>
                    </p>
                    <p className="t-small text-ink-muted">
                      Authorization letter, trademark certificate or photos. PDF, JPG, PNG or WebP; up to 5 files.
                    </p>
                    <FileUpload
                      rules={[DOCUMENT_RULE, IMAGE_RULE]}
                      maxFiles={5}
                      onUpload={async (file, uctx) => {
                        const purpose = file.type === "application/pdf" ? "product_document" : "product_image";
                        const id = await uploadFile(file, purpose, uctx, workspaceKey);
                        setUploads((u) => [...u, id]);
                        return { id };
                      }}
                    />
                  </div>
                  <div className="flex flex-col-reverse gap-2 @2xl:flex-row @2xl:justify-end">
                    {canEdit ? (
                      <Button asChild variant="ghost">
                        <Link href={`/supplier/products/${encodeURIComponent(p.id)}/edit`}>Edit Listing Instead</Link>
                      </Button>
                    ) : null}
                    <Button type="submit" variant="primary" loading={busy} data-testid="appeal-submit">
                      Submit Appeal
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          ) : (
            <div data-testid="appeal-unavailable">
              <InlineAlert tone="info" title="An appeal isn't available for this product">
                {p.status === "pending_review"
                  ? "This product is waiting for moderation, for example because an appeal is already open."
                  : p.status === "rejected"
                    ? "Your role can't appeal moderation decisions. Ask your company Owner or a Manager."
                    : "Only rejected products can be appealed."}
              </InlineAlert>
            </div>
          )}
        </div>

        <Card className="flex flex-col gap-4" data-testid="appeal-history">
          <h2 className="t-h3 text-ink">History</h2>
          <StatusTimeline
            label="Moderation history"
            entries={timeline}
            loading={history.res.state === "loading"}
            {...(history.res.state === "error"
              ? { error: "We couldn't load the history.", onRetry: () => void history.reload() }
              : {})}
          />
          {p.status === "pending_review" || done ? (
            <p className="t-small text-ink-muted">Re-review decision: usually within 2 business days.</p>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
