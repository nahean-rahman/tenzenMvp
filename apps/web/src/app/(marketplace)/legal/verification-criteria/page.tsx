import { BadgeCheck, CircleDashed, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { formatDate } from "@tenzen/shared";
import { Badge, Breadcrumbs, Card, ErrorState, InlineAlert } from "@tenzen/ui";
import { DRAFT_LABEL, LEGAL_DRAFT_BANNER } from "@/components/content/legal-docs";
import { levelLabel } from "@/components/supplier/copy";
import { legalMetadata, legalTextApproved } from "@/server/legal";
import { verificationCriteria } from "@/server/services/verification-policy";

export function generateMetadata(): Metadata {
  return legalMetadata({
    title: "Verification Criteria",
    description:
      "The supplier verification levels on Tenzen.shop and the documents each level needs.",
    canonicalPath: "/legal/verification-criteria",
  });
}
export const dynamic = "force-dynamic";

const LINK =
  "text-brand-orange-ink underline underline-offset-2 rounded-sm focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/**
 * WF-089 `/legal/verification-criteria` (VPOL-01, read in-process). Public and read-only (BR-ADM-12): the wireframe's
 * "Edit Policy" and "Flagging Rules" actions are not built. Levels and required documents are fixed by BR-VER-03;
 * the wording is a DRAFT placeholder in every environment, production included, until the founder approves it
 * (D-19, SEO-17: LEGAL_TEXT_APPROVED). The banner does not depend on the data load.
 */
export default async function VerificationCriteriaPage() {
  const draft = !legalTextApproved();
  let data: Awaited<ReturnType<typeof verificationCriteria>> | null = null;
  try {
    data = await verificationCriteria();
  } catch (e) {
    console.error("verification criteria: read failed", e instanceof Error ? e.message : e);
  }

  return (
    <article
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6 px-4 py-6 md:px-8 md:py-10"
      data-testid="verification-criteria"
    >
      <Breadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: "Policies" },
          { label: "Verification Criteria" },
        ]}
      />
      <header className="flex flex-col items-start gap-3">
        {draft ? (
          <Badge tone="warning" data-testid="draft-label">
            {DRAFT_LABEL}
          </Badge>
        ) : null}
        <h1 className="t-h1 text-ink">Compliance Policy &amp; Verification Criteria</h1>
        {data ? (
          <p className="t-body text-ink-muted" data-testid="criteria-updated">
            Updated {formatDate(data.updatedAt)}
          </p>
        ) : null}
        <p className="t-body-lg max-w-3xl text-ink-muted">
          Every supplier on Tenzen.shop starts Unverified. Our verification team checks the
          documents below; each level needs its own documents and those of every level before it.
        </p>
      </header>

      {!data ? (
        <div data-testid="criteria-error">
          <ErrorState
            title="The verification criteria couldn't load"
            message="Something went wrong on our side. Reload the page in a moment."
            supportHref="/help"
          />
        </div>
      ) : (
        <>
          {draft ? (
            <div data-testid="legal-draft-banner">
              <InlineAlert tone="warning" title={LEGAL_DRAFT_BANNER}>
                This is a draft. The final compliance policy has not been approved or published yet.
                The levels and documents below are the ones our verification team uses today.
                Nothing on this page is legal advice.
              </InlineAlert>
            </div>
          ) : null}
          <section aria-labelledby="levels-heading" className="flex flex-col gap-4">
            <h2 id="levels-heading" className="t-h2 text-ink">
              Verification levels
            </h2>
            <ul
              className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
              data-testid="criteria-levels"
            >
              <li>
                <Card className="flex h-full flex-col gap-3" data-level="unverified">
                  <Badge tone="neutral" icon={<CircleDashed size={12} />} className="self-start">
                    {levelLabel("unverified")}
                  </Badge>
                  <h3 className="t-h4 text-ink">Registered</h3>
                  <p className="t-body text-ink-muted">Registered, documents not yet checked.</p>
                  <ul className="t-body flex list-disc flex-col gap-1 pl-5 text-ink">
                    <li>Not shown in supplier search or discovery lists</li>
                    <li>Can view RFQs but cannot quote on them</li>
                  </ul>
                </Card>
              </li>
              {data.levels.map((l) => (
                <li key={l.level}>
                  <Card className="flex h-full flex-col gap-3" data-level={l.level}>
                    <Badge
                      tone={l.level === "audited" ? "action" : "teal"}
                      icon={
                        l.level === "audited" ? <BadgeCheck size={12} /> : <ShieldCheck size={12} />
                      }
                      className="self-start"
                    >
                      {levelLabel(l.level)}
                    </Badge>
                    <p className="t-body text-ink-muted">{l.description}</p>
                    <h3 className="t-body-strong text-ink">Documents needed</h3>
                    <ul className="t-body flex list-disc flex-col gap-1 pl-5 text-ink">
                      {l.requiredDocuments.map((d) => (
                        <li key={d.kind}>{d.label}</li>
                      ))}
                    </ul>
                  </Card>
                </li>
              ))}
            </ul>
            <p className="t-body text-ink-muted">
              Certifications such as ISO 9001 or OEKO-TEX are optional and are shown on your profile
              once checked.
            </p>
          </section>

          <section aria-labelledby="faq-heading" className="flex flex-col gap-3">
            <h2 id="faq-heading" className="t-h2 text-ink">
              Policy FAQ
            </h2>
            <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface-raised">
              {[
                {
                  q: "Which files can I upload?",
                  a: "PDF documents up to 20 MB, and JPG, PNG or WebP images up to 10 MB. Scan every page, including stamps and signatures.",
                },
                {
                  q: "What happens when a document is about to expire?",
                  a: `We remind you ${data.expiryWarningDays} days before a document expires. Replace it in your Verification Center before the expiry date; an expired document is flagged and you are notified.`,
                },
                {
                  q: "Who can see my documents?",
                  a: "Verification documents are private. Only your company team and Tenzen's verification staff can open them; buyers see your badge, not the files.",
                },
                {
                  q: "Do I need a badge to quote on RFQs?",
                  a: "Yes. Suppliers need at least Verified to quote, and some RFQs are open to Verified Exporters or higher only.",
                },
              ].map((f) => (
                <details key={f.q} className="group px-4 py-1">
                  <summary className="t-body-strong flex min-h-11 cursor-pointer items-center text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent">
                    {f.q}
                  </summary>
                  <p className="t-body pb-3 text-ink-muted">{f.a}</p>
                </details>
              ))}
            </div>
          </section>
        </>
      )}

      <p className="t-body text-ink-muted">
        Ready to get verified?{" "}
        <Link href="/auth/sign-up?type=supplier" className={LINK}>
          Register as a supplier
        </Link>{" "}
        or open your{" "}
        <Link href="/supplier/verification" className={LINK}>
          Verification Center
        </Link>
        . Questions? Visit the{" "}
        <Link href="/help" className={LINK}>
          Help Center
        </Link>
        .
      </p>
    </article>
  );
}
