"use client";
import { Send } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatDate } from "@tenzen/shared";
import {
  Button,
  Card,
  ConflictBanner,
  EmptyState,
  FormField,
  InlineAlert,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import {
  describeFailure,
  getVerification,
  submitVerification,
  type ApiFailure,
  type SupplierVerification,
} from "../api";
import { docLabel, levelLabel } from "../copy";
import { VerificationDocuments } from "../documents";
import { LoadFailure, PageSkeleton, SessionExpired, useResource } from "../states";

const NEXT = "/supplier/verification/resubmit";
const NEEDS_ACTION = new Set(["rejected", "info_requested", "expired", "expiring"]);

/**
 * Documents to fix: the ones the team sent back (lastInfoRequest / statuses needing action), plus any the supplier
 * replaced on this page (they stay listed after the upload). When nothing specific was sent back, the required
 * documents still missing are offered instead.
 */
function rowsToFix(v: SupplierVerification, replaced: readonly string[]) {
  const asked = new Set(v.lastInfoRequest?.documentIds ?? []);
  const docs = v.documents.filter((d) => asked.has(d.id) || NEEDS_ACTION.has(d.status));
  const kinds = [...new Set([...docs.map((d) => d.kind), ...replaced])];
  if (kinds.length === 0) {
    for (const c of v.checklist) {
      if (
        c.requiredFor !== "optional" &&
        (c.status === "not_uploaded" || c.status === "rejected")
      ) {
        kinds.push(c.kind);
      }
    }
  }
  return kinds.map((kind) => ({
    kind,
    label: docLabel(kind),
    required: true,
    description: "Upload a corrected file: every page, including stamps and signatures.",
  }));
}

/** WF-087 Verification Resubmission: fix the requested documents (VER-03) and resubmit (VER-05). */
export function ResubmitForm({
  canWrite,
  canSubmit,
  workspaceKey,
}: {
  canWrite: boolean;
  canSubmit: boolean;
  workspaceKey: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const { res, reload } = useResource(getVerification);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [replaced, setReplaced] = useState<string[]>([]);
  const banner = useRef<HTMLDivElement>(null);
  const { dialogProps, requestLeave } = useUnsavedChangesGuard(
    (note.trim() !== "" || replaced.length > 0) && !busy,
  );
  useEffect(() => {
    if (failure?.status === 409) banner.current?.focus();
  }, [failure]);

  if (res.state === "loading")
    return <PageSkeleton label="Loading the resubmission form" cards={2} />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="the resubmission form"
        next={NEXT}
        exit={{ href: "/supplier/verification", label: "Go to Verification Center" }}
      />
    );
  }
  const v = res.data;
  const header = (
    <header>
      <h1 className="t-h1 text-ink">Verification Resubmission</h1>
      <p className="t-body-lg mt-1 text-ink-muted" data-testid="resubmit-subtitle">
        {/* The instruction only applies while the team has asked for changes (UX-19). */}
        {v.status === "info_requested"
          ? `Fix the items below and resubmit.${v.currentLevel !== "unverified" ? " Your current level stays active during review." : ""}`
          : "Documents the verification team asks you to fix appear here."}
      </p>
    </header>
  );

  if (v.status !== "info_requested") {
    return (
      <div className="flex flex-col gap-6" data-testid="resubmit-page">
        {header}
        <div data-testid="resubmit-empty">
          <EmptyState
            title="Nothing to resubmit"
            description="The verification team hasn't asked for changes. You'll be notified if they do."
            action={
              <Button asChild variant="primary">
                <Link href="/supplier/verification">Go to Verification Center</Link>
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  const rows = rowsToFix(v, replaced);
  const noteError = note.length > 1000 ? "Use at most 1,000 characters." : undefined;
  const stillOpen = rows.filter((r) => {
    const d = v.documents.filter((x) => x.kind === r.kind).at(-1);
    return !d || d.status === "rejected" || d.status === "info_requested" || d.status === "expired";
  });

  const resubmit = async () => {
    if (noteError) return;
    setBusy(true);
    setFailure(null);
    const r = await submitVerification({
      levelRequested: v.levelRequested,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      setFailure(r);
      return;
    }
    toast.toast({ tone: "success", title: "Resubmitted for review" });
    router.push("/supplier/verification?submitted=1");
  };

  return (
    <div className="flex flex-col gap-6" data-testid="resubmit-page">
      {header}
      {failure?.status === 401 ? (
        <SessionExpired next={NEXT} />
      ) : failure?.status === 409 ? (
        <ConflictBanner
          ref={banner}
          resource="your verification case"
          onReload={() => {
            setFailure(null);
            void reload();
          }}
        >
          {failure.message ?? "Reload to see the latest status."}
        </ConflictBanner>
      ) : failure ? (
        <InlineAlert tone="error" title="Your resubmission wasn't sent">
          {describeFailure(failure)}
        </InlineAlert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card
          as="section"
          aria-labelledby="resubmit-heading"
          className="flex min-w-0 flex-col gap-5"
        >
          <h2 id="resubmit-heading" className="t-h3 text-ink">
            Resubmit Documents
          </h2>
          {v.lastInfoRequest ? (
            <InlineAlert tone="warning" title="Resubmission requested">
              <span data-testid="resubmit-request">
                Verification team ({formatDate(v.lastInfoRequest.requestedAt)}): &ldquo;
                {v.lastInfoRequest.message}
                &rdquo;
              </span>
            </InlineAlert>
          ) : null}
          <p className="t-small text-ink-muted">Level requested: {levelLabel(v.levelRequested)}</p>
          {rows.length ? (
            <VerificationDocuments
              testId="resubmit-documents"
              label="Documents to fix"
              verification={v}
              rows={rows}
              canWrite={canWrite}
              workspaceKey={workspaceKey}
              onChanged={(doc) => {
                if (doc)
                  setReplaced((prev) => (prev.includes(doc.kind) ? prev : [...prev, doc.kind]));
                void reload({ quiet: true });
              }}
              showSummary={false}
            />
          ) : (
            <p className="t-body text-ink-muted">
              No document was sent back. Add a note explaining your answer and resubmit.
            </p>
          )}
          {!canWrite ? (
            <p className="t-body text-ink-muted">
              Only the Owner or a Manager can upload documents.
            </p>
          ) : null}
          <FormField label="Note to verification team" optional error={noteError}>
            <Textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Uploaded the full 3-page ERC scan."
            />
          </FormField>
          {stillOpen.length && rows.length ? (
            <p className="t-small text-ink-muted" data-testid="resubmit-still-open">
              Still to upload: {stillOpen.map((r) => r.label).join(", ")}.
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-3 @2xl:flex-row @2xl:justify-end">
            <Button
              variant="outline"
              size="lg"
              onClick={() => requestLeave(() => router.push("/supplier/verification"))}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="lg"
              loading={busy}
              iconLeft={<Send aria-hidden="true" size={18} />}
              onClick={() => void resubmit()}
              {...(canSubmit
                ? {}
                : { disabledReason: "Only the company Owner can resubmit for review." })}
              data-testid="resubmit-submit"
            >
              Resubmit for Review
            </Button>
          </div>
        </Card>
        <Card as="section" aria-labelledby="tips-heading" className="flex flex-col gap-2">
          <h2 id="tips-heading" className="t-h4 text-ink">
            Tips
          </h2>
          <ul className="t-body flex list-disc flex-col gap-1 pl-5 text-ink-muted">
            <li>Scan in colour at 300 dpi.</li>
            <li>Include every page, including stamps and signatures.</li>
            <li>Use PDF up to 20 MB, or JPG, PNG or WebP up to 10 MB.</li>
          </ul>
          <Link
            href="/legal/verification-criteria"
            className="t-body mt-1 inline-flex min-h-11 items-center text-brand-orange-ink underline underline-offset-2 md:min-h-8"
          >
            Read Verification Criteria
          </Link>
        </Card>
      </div>
      <UnsavedChangesDialog {...dialogProps} formName="Verification resubmission" />
    </div>
  );
}
