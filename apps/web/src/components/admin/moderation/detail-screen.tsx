"use client";
// WF-064 Product moderation detail (MOD-02): the submitted listing, field diff for an edit to a live listing, rule
// flags (D-09: rule-based, no scoring; FLAG-06 dismiss / mark actioned), supplier, history, and the action panel for
// Super Admin and Moderator: Approve (MOD-03), Request changes with field comments (MOD-05) or Reject with a reason
// (MOD-04). An open appeal (FF_MODERATION_APPEALS) is decided with Uphold / Overturn (MOD-09) instead.
import { deferFocus } from "@tenzen/ui/focus";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { ArrowRight, Plus, Trash2, Zap } from "lucide-react";
import { formatMoney, type Currency } from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  ConfirmDialog,
  ConflictBanner,
  DateText,
  FieldDiff,
  FieldDiffList,
  FormField,
  IconButton,
  InlineAlert,
  RadioGroup,
  RecordId,
  Select,
  StatusBadge,
  StatusTimeline,
  Textarea,
  UnsavedChangesDialog,
  VerificationBadge,
  useToast,
  useUnsavedChangesGuard,
  type TimelineEntry,
} from "@tenzen/ui";
import {
  approveProduct,
  decideAppeal,
  describeFailure,
  fieldErrors,
  getModerationItem,
  listAppeals,
  moderationQueue,
  rejectProduct,
  requestProductChanges,
  resolveFlagHit,
  type ApiFailure,
  type FlagHit,
  type ModerationAppeal,
  type ModerationDetail,
  type ModerationProduct,
  type MoneyJ,
} from "../common/api";
import { DetailSkeleton, LoadFailure, PageHeader, ReasonDialog, SEVERITY, useResource } from "../common/ui";
import { focusFirstInvalid } from "@/lib/focus-after";
import { PRODUCT_FIELD_LABEL } from "@/lib/product-field-labels";
import { KIND_LABEL, REASON_LABEL, REASON_OPTIONS, richTextToPlain } from "./shared";

type Decision = "approve" | "request_changes" | "reject";

const FIELD_LABEL = PRODUCT_FIELD_LABEL;
const COMMENT_FIELDS = [
  "name",
  "description",
  "images",
  "categoryId",
  "priceMin",
  "moq",
  "hsCode",
  "leadTimeDays",
  "attributes",
  "documents",
  "certifications",
  "packaging",
].map((f) => ({ value: f, label: FIELD_LABEL[f]! }));

const HISTORY_LABEL: Record<string, string> = {
  created: "Created",
  submitted: "Submitted for review",
  revision_submitted: "Edit submitted",
  approved: "Approved",
  rejected: "Rejected",
  changes_requested: "Changes requested",
  archived: "Archived",
  unarchived: "Unarchived",
  category_reassigned: "Category reassigned",
  appeal_opened: "Appeal opened",
  appeal_decided: "Appeal decided",
};

const money = (m: MoneyJ | null) =>
  m ? formatMoney({ amountMinor: m.amountMinor, currency: m.currency as Currency }) : null;

function priceText(p: ModerationProduct): string {
  if (p.priceType === "tiered" && p.priceTiers.length) {
    const vals = p.priceTiers.map((t) => t.unitPrice.amountMinor);
    const cur = p.priceTiers[0]!.unitPrice.currency;
    return `${money({ amountMinor: Math.min(...vals), currency: cur })} – ${money({ amountMinor: Math.max(...vals), currency: cur })}`;
  }
  const lo = money(p.priceMin);
  const hi = money(p.priceMax);
  if (lo && hi && lo !== hi) return `${lo} – ${hi}`;
  return lo ?? hi ?? "—";
}

function valueText(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return richTextToPlain(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) {
    return v
      .map((x) =>
        x && typeof x === "object"
          ? "amountMinor" in x
            ? (money(x as MoneyJ) ?? "")
            : "unitPrice" in x
              ? `${(x as { minQty: number }).minQty}+: ${money((x as { unitPrice: MoneyJ }).unitPrice)}`
              : "uploadId" in x
                ? ((x as { alt?: string; name?: string }).alt ?? (x as { name?: string }).name ?? "file")
                : JSON.stringify(x)
          : String(x),
      )
      .join(", ");
  }
  if (typeof v === "object" && v && "amountMinor" in v) return money(v as MoneyJ) ?? "";
  return JSON.stringify(v);
}

export function ModerationDetailScreen({
  productId,
  canDecide,
  canViewRules,
  appealsOn,
}: {
  productId: string;
  canDecide: boolean;
  canViewRules: boolean;
  appealsOn: boolean;
}) {
  const here = `/admin/moderation/${productId}`;
  const { res, reload, set } = useResource(() => getModerationItem(productId), [productId]);

  if (res.state === "loading") return <DetailSkeleton label="Loading the listing" />;
  if (res.state === "error") {
    return (
      <div className="mx-auto max-w-(--layout-content-max)">
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="this listing" next={here} headingLevel={1} />
      </div>
    );
  }
  return (
    <Detail
      d={res.data}
      productId={productId}
      canDecide={canDecide}
      canViewRules={canViewRules}
      appealsOn={appealsOn}
      onReload={() => reload()}
      onDecided={set}
    />
  );
}

function Detail({
  d,
  productId,
  canDecide,
  canViewRules,
  appealsOn,
  onReload,
  onDecided,
}: {
  d: ModerationDetail;
  productId: string;
  canDecide: boolean;
  canViewRules: boolean;
  appealsOn: boolean;
  onReload: () => Promise<unknown>;
  onDecided: (d: ModerationDetail) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const p = d.submitted;
  const [nexting, setNexting] = useState(false);
  const reviewable = d.allowedActions.includes("approve");
  const pendingAppeal = appealsOn && p.status === "pending_review" && !reviewable;

  const goNext = async () => {
    setNexting(true);
    const r = await moderationQueue({ limit: 5 });
    setNexting(false);
    const next = r.ok ? r.data.items.find((i) => i.productId !== productId) : undefined;
    if (!r.ok) {
      toast.toast({ tone: "error", title: "Couldn't open the next listing", description: describeFailure(r, "load") });
      return;
    }
    if (!next) {
      toast.toast({ tone: "info", title: "The queue is clear", description: "No other listing is waiting for review." });
      return;
    }
    router.push(`/admin/moderation/${next.productId}`);
  };

  const history: TimelineEntry[] = [...d.history].reverse().map((h, i) => ({
    id: `${h.at}-${i}`,
    action: HISTORY_LABEL[h.type] ?? h.type,
    actor: h.actor.name,
    at: h.at,
    ...(h.note || h.reasonCode
      ? {
          note: [h.reasonCode ? REASON_LABEL[h.reasonCode as keyof typeof REASON_LABEL] ?? h.reasonCode : null, h.note]
            .filter(Boolean)
            .join(": "),
        }
      : {}),
  }));

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="moderation-detail">
      <PageHeader
        breadcrumb={
          <Breadcrumbs linkComponent={Link} items={[{ label: "Product Moderation", href: "/admin/moderation" }, { label: productId }]} />
        }
        title={`Moderation — ${productId}`}
        subtitle={`${p.name} · ${d.supplier.name}`}
        actions={
          <>
            <StatusBadge domain="product" status={p.status} />
            {d.kind === "edit" ? <Badge tone="info">Edit to live listing</Badge> : null}
            <Button
              variant="outline"
              loading={nexting}
              iconRight={<ArrowRight aria-hidden="true" size={16} />}
              onClick={() => void goNext()}
              data-testid="moderation-next"
            >
              Next
            </Button>
          </>
        }
      />
      <div className="grid gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="listing-h" className="p-4 @2xl:p-6" data-testid="listing">
            <h2 id="listing-h" className="t-h3 text-ink">
              Listing — {productId}
            </h2>
            <p className="t-body-strong mb-4 mt-1 break-words text-ink">{p.name}</p>
            {p.images.length ? (
              <ul className="mb-4 flex gap-2 overflow-x-auto" aria-label="Product images">
                {p.images.map((im) => (
                  <li key={im.uploadId} className="shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element -- served by the app's file route */}
                    <img
                      src={im.url}
                      alt={im.alt ?? `${p.name} image ${im.position + 1}`}
                      className="size-24 rounded-md border border-line object-cover"
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="t-small mb-4 text-ink-muted">No images.</p>
            )}
            <dl className="grid gap-x-6 gap-y-3 @2xl:grid-cols-2">
              <Info label="Category">{p.category.path.join(" › ") || p.category.name}</Info>
              <Info label="Price">
                {priceText(p)}
                {p.unit ? ` / ${p.unit}` : ""}
              </Info>
              <Info label="MOQ">{p.moq !== null ? `${p.moq} ${p.unit ?? ""}`.trim() : "—"}</Info>
              <Info label="HS code">{p.hsCode ?? "—"}</Info>
              <Info label="Lead time">{p.leadTimeDays !== null ? `${p.leadTimeDays} days` : "—"}</Info>
              <Info label="Export markets">{p.exportMarkets.length ? p.exportMarkets.join(", ") : "—"}</Info>
            </dl>
            <div className="mt-4">
              <h3 className="t-body-strong text-ink">Description</h3>
              <p className="t-body mt-1 whitespace-pre-line break-words text-ink">
                {richTextToPlain(p.description) || "No description."}
              </p>
            </div>
          </Card>

          {d.kind === "edit" ? (
            <Card as="section" aria-labelledby="diff-h" className="p-4 @2xl:p-6" data-testid="moderation-diff">
              <h2 id="diff-h" className="t-h3 mb-4 text-ink">
                Proposed changes
              </h2>
              <FieldDiffList label={`Proposed changes to ${productId}`} changedCount={d.diff.length}>
                {d.diff.map((f) => (
                  <FieldDiff
                    key={f.field}
                    label={FIELD_LABEL[f.field] ?? f.field}
                    current={valueText(f.before)}
                    proposed={valueText(f.after)}
                    changed
                    currentLabel="Live"
                    proposedLabel="Submitted"
                  />
                ))}
              </FieldDiffList>
            </Card>
          ) : null}

          <FlagsCard flags={d.flags} canDecide={canDecide} canViewRules={canViewRules} onChanged={() => void onReload()} />
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {pendingAppeal && canDecide ? (
            <AppealPanel productId={productId} onDecided={() => void onReload()} />
          ) : reviewable ? (
            <ActionPanel d={d} productId={productId} onDecided={onDecided} onReload={onReload} />
          ) : (
            <Card as="section" aria-labelledby="panel-h" className="p-4 @2xl:p-6" data-testid="action-panel-readonly">
              <h2 id="panel-h" className="t-h3 mb-2 text-ink">
                Action Panel
              </h2>
              <p className="t-body text-ink-muted">
                {!canDecide
                  ? "Your staff role can view the queue but not decide listings. Super Admins and Moderators decide."
                  : p.moderation
                    ? `Decided: ${HISTORY_LABEL[p.moderation.decision] ?? p.moderation.decision}. Nothing is waiting for review.`
                    : "Nothing is waiting for review on this listing."}
              </p>
            </Card>
          )}

          <Card as="section" aria-labelledby="supplier-h" className="p-4 @2xl:p-6">
            <h2 id="supplier-h" className="t-h3 mb-3 text-ink">
              Supplier
            </h2>
            <p className="t-body-strong">
              <Link
                className="text-brand-orange-ink underline underline-offset-2"
                href={`/admin/suppliers?q=${encodeURIComponent(d.supplier.id)}`}
              >
                {d.supplier.name}
              </Link>
            </p>
            <p className="t-small mt-1 flex flex-wrap items-center gap-2 text-ink-muted">
              <RecordId id={d.supplier.id} />
              {d.supplier.verificationLevel === "unverified" ? (
                <Badge tone="neutral">Unverified</Badge>
              ) : (
                <VerificationBadge level={d.supplier.verificationLevel} />
              )}
              {d.supplier.status === "suspended" ? <Badge tone="error">Suspended</Badge> : null}
            </p>
          </Card>

          <Card as="section" aria-labelledby="history-h" className="p-4 @2xl:p-6">
            <h2 id="history-h" className="t-h3 mb-3 text-ink">
              History
            </h2>
            <StatusTimeline label="Moderation history" entries={history} />
          </Card>
        </div>
      </div>
    </div>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body break-words text-ink">{children}</dd>
    </div>
  );
}

function FlagsCard({
  flags,
  canDecide,
  canViewRules,
  onChanged,
}: {
  flags: FlagHit[];
  canDecide: boolean;
  canViewRules: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [resolving, setResolving] = useState<{ hit: FlagHit; resolution: "dismissed" | "actioned" } | null>(null);
  return (
    <Card as="section" aria-labelledby="flags-h" className="p-4 @2xl:p-6" data-testid="flags">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="flags-h" className="t-h3 text-ink">
          Automated Flags
        </h2>
        {canViewRules ? (
          <Button asChild variant="link">
            <Link href="/admin/settings/verification">Rules</Link>
          </Button>
        ) : null}
      </div>
      {flags.length === 0 ? (
        <p className="t-body text-ink-muted">No rule matched this listing.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {flags.map((h) => (
            <li key={h.id} className="flex flex-col gap-2 rounded-md border border-line p-3" data-testid="flag-hit">
              <div className="flex flex-wrap items-start gap-2">
                <Zap aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-caution" />
                <span className="t-body min-w-0 flex-1">
                  {h.label}
                  {h.matchedText ? <span className="text-ink-muted"> — matched “{h.matchedText}”</span> : null}
                </span>
                <Badge tone={SEVERITY[h.severity]?.tone ?? "neutral"}>{SEVERITY[h.severity]?.label ?? h.severity}</Badge>
                <Badge tone={h.status === "open" ? "warning" : "neutral"}>
                  {h.status === "open" ? "Open" : h.status === "dismissed" ? "Dismissed" : "Actioned"}
                </Badge>
              </div>
              {h.status !== "open" && h.resolutionNote ? (
                <p className="t-small text-ink-muted">
                  {h.resolvedBy?.name ?? "Staff"}: {h.resolutionNote}
                </p>
              ) : null}
              {h.status === "open" && canDecide ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setResolving({ hit: h, resolution: "dismissed" })}>
                    Dismiss Flag
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setResolving({ hit: h, resolution: "actioned" })}>
                    Mark Actioned
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ReasonDialog
        open={resolving !== null}
        onOpenChange={(o) => !o && setResolving(null)}
        title={resolving?.resolution === "dismissed" ? "Dismiss this flag?" : "Mark this flag as actioned?"}
        description={
          resolving?.resolution === "dismissed"
            ? "Use this when the rule matched by mistake. The flag stays in the history."
            : "Use this when the problem the flag points to was dealt with."
        }
        confirmLabel={resolving?.resolution === "dismissed" ? "Dismiss Flag" : "Mark Actioned"}
        reasonLabel="Note"
        testId="flag-resolve-dialog"
        onConfirm={async (note) => {
          if (!resolving) return null;
          const r = await resolveFlagHit(resolving.hit.id, { resolution: resolving.resolution, note });
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: resolving.resolution === "dismissed" ? "Flag dismissed" : "Flag marked as actioned" });
          onChanged();
          return null;
        }}
      />
    </Card>
  );
}

function ActionPanel({
  d,
  productId,
  onDecided,
  onReload,
}: {
  d: ModerationDetail;
  productId: string;
  onDecided: (d: ModerationDetail) => void;
  onReload: () => Promise<unknown>;
}) {
  const toast = useToast();
  // No default decision (UX-4): approving, requesting changes and rejecting are each a deliberate choice.
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reasonCode, setReasonCode] = useState("");
  const [note, setNote] = useState("");
  const [comments, setComments] = useState<{ field: string; text: string }[]>([{ field: "description", text: "" }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState<ApiFailure | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const openFlags = d.flags.filter((f) => f.status === "open");
  const [reloading, setReloading] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const conflictRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = note.trim() !== "" || comments.some((c) => c.text.trim() !== "");
  const guard = useUnsavedChangesGuard(dirty && !busy);

  const reset = () => {
    setNote("");
    setReasonCode("");
    setComments([{ field: "description", text: "" }]);
    setErrors({});
    setFormError(null);
  };

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!decision) e.decision = "Choose a decision.";
    if (decision === "reject") {
      if (!reasonCode) e.reasonCode = "Choose a reason.";
      if (note.trim().length < 3) e.note = "Tell the supplier what to fix (at least 3 characters).";
    }
    if (decision === "request_changes") {
      const filled = comments.filter((c) => c.text.trim());
      if (filled.length === 0) e.comments = "Comment on at least one field.";
      if (new Set(filled.map((c) => c.field)).size !== filled.length) e.comments = "Each field can have one comment.";
    }
    setErrors(e);
    // A11Y-08: focus the first invalid control (decision, reason, then message).
    if (Object.keys(e).length) {
      if (e.comments) deferFocus(() => formRef.current?.querySelector<HTMLElement>('[data-testid="field-comment-0"]'), { task: true });
      else focusFirstInvalid(() => formRef.current);
    }
    return Object.keys(e).length === 0;
  };

  const run = async () => {
    setBusy(true);
    setFormError(null);
    setConflict(null);
    const r =
      decision === "approve"
        ? await approveProduct(productId, note.trim() || undefined)
        : decision === "reject"
          ? await rejectProduct(productId, { reasonCode, note: note.trim() })
          : await requestProductChanges(productId, {
              fieldComments: Object.fromEntries(
                comments.filter((c) => c.text.trim()).map((c) => [c.field, c.text.trim()]),
              ),
              ...(note.trim() ? { note: note.trim() } : {}),
            });
    setBusy(false);
    if (!r.ok) {
      if (r.status === 409) {
        setConflict(r);
        deferFocus(() => conflictRef.current, { task: true });
        return;
      }
      const fe = fieldErrors(r);
      if (Object.keys(fe).length) setErrors(fe);
      setFormError(describeFailure(r));
      return;
    }
    reset();
    toast.toast({
      tone: "success",
      title:
        decision === "approve"
          ? `${productId} approved`
          : decision === "reject"
            ? `${productId} rejected`
            : `Changes requested on ${productId}`,
      description: "The supplier was told by in-app notice and email.",
    });
    onDecided(r.data);
  };

  const submitLabel =
    decision === "approve"
      ? "Approve Listing"
      : decision === "reject"
        ? "Reject Listing"
        : decision === "request_changes"
          ? "Request Changes"
          : "Submit Decision";

  return (
    <Card as="section" aria-labelledby="panel-h" className="p-4 @2xl:p-6" data-testid="action-panel">
      <h2 id="panel-h" className="t-h3 mb-4 text-ink">
        Action Panel
      </h2>
      <p className="t-small mb-4 text-ink-muted">{KIND_LABEL[d.kind]}</p>
      {conflict ? (
        <ConflictBanner
          ref={conflictRef}
          resource={`listing ${productId}`}
          reloading={reloading}
          onReload={async () => {
            setReloading(true);
            await onReload();
            setReloading(false);
            setConflict(null);
          }}
          className="mb-4"
        >
          {conflict.message ?? "Another moderator decided it first."} Reload to see the latest state; your note is kept until you reload.
        </ConflictBanner>
      ) : null}
      <form
        ref={formRef}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!validate()) return;
          if (decision === "reject") setConfirmReject(true);
          else if (decision === "approve" && openFlags.length > 0) setConfirmApprove(true);
          else void run();
        }}
      >
        <FormField label="Decision" required error={errors.decision}>
          <RadioGroup
            name="decision"
            options={[
              { value: "request_changes", label: "Request Changes", hint: "The supplier fixes the fields you comment on." },
              { value: "reject", label: "Reject Listing", hint: "Stays off the marketplace, with a policy reason." },
              { value: "approve", label: "Approve Listing", hint: "Goes live in the marketplace now." },
            ]}
            value={decision ?? ""}
            onValueChange={(v) => {
              setDecision(v as Decision);
              setErrors({});
              setFormError(null);
            }}
          />
        </FormField>
        {decision === "approve" && openFlags.length > 0 ? (
          <InlineAlert tone="warning" title={`${openFlags.length} open ${openFlags.length === 1 ? "flag" : "flags"}`}>
            Dismiss or action the flags first, or confirm that you approve with them open.
          </InlineAlert>
        ) : null}
        {decision === "reject" ? (
          <FormField label="Policy reason" required error={errors.reasonCode}>
            <Select options={REASON_OPTIONS} value={reasonCode} onValueChange={setReasonCode} placeholder="Choose a reason" />
          </FormField>
        ) : null}
        {decision === "request_changes" ? (
          <fieldset className="flex flex-col gap-3" data-testid="field-comments">
            <legend className="t-body-strong mb-1 text-ink">Field comments</legend>
            {comments.map((c, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-md border border-line p-3">
                <div className="flex items-end gap-2">
                  <FormField label={`Field ${i + 1}`} className="min-w-0 flex-1">
                    <Select
                      options={COMMENT_FIELDS}
                      value={c.field}
                      onValueChange={(v) => setComments((cur) => cur.map((x, j) => (j === i ? { ...x, field: v } : x)))}
                    />
                  </FormField>
                  {comments.length > 1 ? (
                    <IconButton
                      label={`Remove comment ${i + 1}`}
                      icon={<Trash2 size={16} />}
                      onClick={() => setComments((cur) => cur.filter((_, j) => j !== i))}
                    />
                  ) : null}
                </div>
                <FormField label={`Comment for ${FIELD_LABEL[c.field] ?? c.field}`}>
                  <Textarea
                    rows={2}
                    maxLength={1000}
                    value={c.text}
                    onChange={(e) => setComments((cur) => cur.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                    data-testid={`field-comment-${i}`}
                  />
                </FormField>
              </div>
            ))}
            {errors.comments || errors.fieldComments ? (
              <p role="alert" className="t-small text-error-strong">
                {errors.comments ?? errors.fieldComments}
              </p>
            ) : null}
            {comments.length < COMMENT_FIELDS.length ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconLeft={<Plus aria-hidden="true" size={16} />}
                onClick={() =>
                  setComments((cur) => [
                    ...cur,
                    { field: COMMENT_FIELDS.find((f) => !cur.some((x) => x.field === f.value))?.value ?? "name", text: "" },
                  ])
                }
              >
                Add Field Comment
              </Button>
            ) : null}
          </fieldset>
        ) : null}
        <FormField
          label={decision === "approve" || decision === null ? "Note (optional)" : "Message to supplier"}
          required={decision === "reject"}
          error={errors.note}
          hint={
            decision === "approve" || decision === null ? "Kept in the history." : "The supplier sees this with the decision."
          }
        >
          <Textarea ref={noteRef} rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} data-testid="decision-note" />
        </FormField>
        {formError ? (
          <InlineAlert tone="error" title="The decision was not saved">
            {formError}
          </InlineAlert>
        ) : null}
        <Button
          type="submit"
          variant={decision === "reject" ? "danger" : "primary"}
          loading={busy && decision !== "reject"}
          fullWidth
          data-testid="decision-submit"
        >
          {submitLabel}
        </Button>
      </form>
      <RejectConfirm
        open={confirmReject}
        onOpenChange={setConfirmReject}
        productId={productId}
        reason={REASON_LABEL[reasonCode as keyof typeof REASON_LABEL] ?? ""}
        onConfirm={run}
      />
      <ConfirmDialog
        open={confirmApprove}
        onOpenChange={setConfirmApprove}
        title={`Approve ${productId} with ${openFlags.length} open ${openFlags.length === 1 ? "flag" : "flags"}?`}
        description={`Open: ${openFlags.map((f) => `${f.label} (${SEVERITY[f.severity]?.label ?? f.severity})`).join("; ")}. The listing goes live and the flags stay open in the history.`}
        confirmLabel="Approve Anyway"
        onConfirm={run}
      />
      <UnsavedChangesDialog {...guard.dialogProps} formName={`Moderation — ${productId}`} />
    </Card>
  );
}

/** Named confirmation before a rejection (destructive decision). */
function RejectConfirm({
  open,
  onOpenChange,
  productId,
  reason,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  productId: string;
  reason: string;
  onConfirm: () => Promise<void>;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Reject ${productId}?`}
      description={`Reason: ${reason}. The listing stays off the marketplace and the supplier gets your message.`}
      confirmLabel="Reject Listing"
      tone="danger"
      onConfirm={onConfirm}
    />
  );
}

function AppealPanel({ productId, onDecided }: { productId: string; onDecided: () => void }) {
  const toast = useToast();
  const { res, reload } = useResource(() => listAppeals({ status: "open" }), [productId]);
  const [deciding, setDeciding] = useState<"uphold" | "overturn" | null>(null);
  if (res.state === "loading") return <DetailSkeleton label="Loading the appeal" />;
  if (res.state === "error") {
    return <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the appeal" next={`/admin/moderation/${productId}`} />;
  }
  const appeal: ModerationAppeal | undefined = res.data.items.find((a) => a.product.id === productId);
  return (
    <Card as="section" aria-labelledby="appeal-h" className="p-4 @2xl:p-6" data-testid="appeal-panel">
      <h2 id="appeal-h" className="t-h3 mb-3 text-ink">
        Appeal
      </h2>
      {!appeal ? (
        <p className="t-body text-ink-muted">No open appeal was found for this listing.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="t-small text-ink-muted">
            Submitted <DateText value={appeal.createdAt} />
            {appeal.originalReason
              ? ` · original reason: ${REASON_LABEL[appeal.originalReason as keyof typeof REASON_LABEL] ?? appeal.originalReason}`
              : ""}
          </p>
          <blockquote className="t-body whitespace-pre-line rounded-md border-l-4 border-line-strong bg-surface p-3">{appeal.message}</blockquote>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setDeciding("overturn")} data-testid="appeal-overturn">
              Overturn and Approve
            </Button>
            <Button variant="outline" onClick={() => setDeciding("uphold")} data-testid="appeal-uphold">
              Uphold Rejection
            </Button>
          </div>
        </div>
      )}
      <ReasonDialog
        open={deciding !== null}
        onOpenChange={(o) => !o && setDeciding(null)}
        title={deciding === "overturn" ? `Overturn the rejection of ${productId}?` : `Uphold the rejection of ${productId}?`}
        description={
          deciding === "overturn"
            ? "The listing is approved and goes live. The supplier is told."
            : "The listing stays rejected. The supplier is told and can edit and resubmit."
        }
        confirmLabel={deciding === "overturn" ? "Overturn Rejection" : "Uphold Rejection"}
        reasonLabel="Decision note"
        reasonHint="Sent to the supplier and recorded in the audit log."
        testId="appeal-dialog"
        onConfirm={async (note) => {
          if (!appeal || !deciding) return null;
          const r = await decideAppeal(appeal.id, { decision: deciding, note });
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: deciding === "overturn" ? "Rejection overturned" : "Rejection upheld" });
          onDecided();
          return null;
        }}
      />
    </Card>
  );
}

