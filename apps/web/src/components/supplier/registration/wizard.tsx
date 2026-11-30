"use client";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  ConflictBanner,
  InlineAlert,
  LoadingRegion,
  SkeletonCard,
  Stepper,
} from "@tenzen/ui";
import type { CountryOption } from "@/lib/countries";
import { describeFailure, getOnboarding, type ApiFailure, type SupplierOnboarding } from "../api";
import { levelLabel } from "../copy";
import { LoadFailure, SessionExpired, useResource } from "../states";
import { StepCompany } from "./step-company";
import { StepFactoryTeam, type CompletionResult } from "./step-factory-team";
import { StepLegalBank } from "./step-legal-bank";

export interface StepProps {
  /** Saved registration (null before SONB-01 created the company). */
  data: SupplierOnboarding | null;
  onSaved: (next: SupplierOnboarding, mode: "continue" | "exit") => void;
  onFailure: (f: ApiFailure) => void;
}

const STEPS = [
  { id: "company", label: "Company Basics", description: "Who you are" },
  { id: "legal_bank", label: "Legal & Bank", description: "Registration and payouts" },
  { id: "factory_team", label: "Factory & Team", description: "Capacity, team and terms" },
] as const;
const STEP_INTRO = [
  "Step 1 of 3: tell buyers who you are.",
  "Step 2 of 3: legal registration and bank account.",
  "Step 3 of 3: factory and team.",
];
const NEXT_STEP_INDEX: Record<string, number> = {
  company: 0,
  legal_bank: 1,
  factory_team: 2,
  terms: 2,
};

const NEXT = "/onboarding/supplier";
/** Same wording as the company profile (company-profile.tsx) when a legal change is held (BR-VER-08). */
const HELD_NOTICE =
  "Legal detail changes were sent for re-verification. Your badge stays until the review completes.";

/**
 * WF-031..033 supplier registration: three steps with progress saved per step (BR-ACC-08), resumed at the first
 * unfinished step (SONB-02). Step 3 completes registration (SONB-04) and submits for verification (VER-05).
 */
export function RegistrationWizard({
  hasCompany,
  categories,
  countries,
  user,
  workspaceKey,
  canManageBank,
}: {
  hasCompany: boolean;
  categories: { id: string; name: string }[] | null;
  countries: CountryOption[];
  user: { name: string; email: string; phone: string };
  /** The supplier workspace key once the company exists (ME-02 switch before uploads). */
  workspaceKey: string | null;
  canManageBank: boolean;
}) {
  const router = useRouter();
  const loaded = useResource(() =>
    hasCompany ? getOnboarding() : Promise.resolve({ ok: true as const, data: null }),
  );
  const base = loaded.res.state === "ready" ? loaded.res.data : null;
  const [dataOverride, setData] = useState<SupplierOnboarding | null | undefined>(undefined);
  const data = dataOverride !== undefined ? dataOverride : base;
  const [stepOverride, setStep] = useState<number | null>(null);
  const step = stepOverride ?? (base?.nextStep ? (NEXT_STEP_INDEX[base.nextStep] ?? 0) : 0);
  // A finished registration goes to the Verification Center.
  const finished = base !== null && base.nextStep === null && dataOverride === undefined;
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  // Review M1 NF-8: legal changes held for re-verification (SONB-03 heldForReview), shown as on the company profile.
  const [held, setHeld] = useState(false);
  const [done, setDone] = useState<CompletionResult | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [reloading, setReloading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const banner = useRef<HTMLDivElement>(null);
  const doneHeading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const [wsKey, setWsKey] = useState(workspaceKey);

  useEffect(() => {
    if (finished) router.replace("/supplier/verification");
  }, [finished, router]);

  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [step]);
  useEffect(() => {
    if (done) doneHeading.current?.focus();
  }, [done]);
  useEffect(() => {
    if (failure?.reason === "stale_version") banner.current?.focus();
  }, [failure]);

  const goTo = (i: number) => {
    moved.current = true;
    setFailure(null);
    setStep(i);
    window.scrollTo({ top: 0 });
  };

  const onSaved = (next: SupplierOnboarding, mode: "continue" | "exit") => {
    const first = data === null;
    setData(next);
    setFailure(null);
    if (next.warnings?.length) setWarning(next.warnings[0]!.message);
    if (next.heldForReview?.length) setHeld(true);
    if (first) {
      // SONB-01 made the caller a supplier Owner and switched the session to the supplier workspace.
      setWsKey(next.company.id ? `supplier:${next.company.id}` : null);
      router.refresh();
    }
    if (mode === "exit") {
      router.push("/supplier");
      return;
    }
    goTo(Math.min(step + 1, STEPS.length - 1));
  };

  const reload = async () => {
    setReloading(true);
    const r = await getOnboarding();
    setReloading(false);
    if (r.ok) {
      setData(r.data);
      setFailure(null);
      setEpoch((e) => e + 1);
    } else {
      setFailure(r);
    }
  };

  if (loaded.res.state === "loading" || finished) {
    return (
      <LoadingRegion label="Loading your registration" className="flex flex-col gap-4">
        <SkeletonCard />
        <SkeletonCard />
      </LoadingRegion>
    );
  }
  if (loaded.res.state === "error") {
    return (
      <LoadFailure
        failure={loaded.res.failure}
        onRetry={() => void loaded.reload()}
        resource="this registration"
        next={NEXT}
        exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
      />
    );
  }

  if (done) return <Completed result={done} headingRef={doneHeading} />;

  const current = step;
  const completed = data?.completedSteps.length ?? 0;
  const sessionLost = failure && failure.status === 401;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card
        tone="raised"
        className="flex min-w-0 flex-col gap-6 md:p-8"
        data-testid="registration-card"
      >
        <Stepper steps={STEPS} current={current} />
        <div>
          <h2
            ref={heading}
            tabIndex={-1}
            className="t-h2 text-ink outline-none"
            data-testid="registration-step"
            data-step={STEPS[current]!.id}
          >
            {STEPS[current]!.label}
          </h2>
          <p className="t-body text-ink-muted">{STEP_INTRO[current]}</p>
        </div>
        {warning ? (
          <InlineAlert tone="info" onDismiss={() => setWarning(null)}>
            {warning} You can continue: our verification team checks every registration.
          </InlineAlert>
        ) : null}
        {held ? (
          <InlineAlert tone="info" onDismiss={() => setHeld(false)}>
            <span data-testid="registration-held-notice">{HELD_NOTICE}</span>
          </InlineAlert>
        ) : null}
        {failure ? (
          <div data-testid="registration-error">
            {sessionLost ? (
              <SessionExpired next={NEXT} />
            ) : failure.reason === "stale_version" ? (
              <ConflictBanner
                ref={banner}
                resource="this registration"
                onReload={() => void reload()}
                reloading={reloading}
              />
            ) : (
              <InlineAlert tone="error" title="Your changes weren't saved">
                {describeFailure(failure)}
              </InlineAlert>
            )}
          </div>
        ) : null}

        {current === 0 ? (
          <StepCompany
            key={`company-${epoch}`}
            data={data}
            categories={categories}
            countries={countries}
            defaults={user}
            onSaved={onSaved}
            onFailure={setFailure}
          />
        ) : current === 1 && data ? (
          <StepLegalBank
            key={`legal-${epoch}`}
            data={data}
            canManageBank={canManageBank}
            workspaceKey={wsKey}
            onSaved={onSaved}
            onFailure={setFailure}
            onBack={() => goTo(0)}
          />
        ) : data ? (
          <StepFactoryTeam
            key={`factory-${epoch}`}
            data={data}
            workspaceKey={wsKey}
            ownerName={user.name}
            ownerEmail={user.email}
            onData={setData}
            onComplete={(r) => {
              setFailure(null);
              setDone(r);
              router.refresh();
            }}
            onFailure={setFailure}
            onBack={() => goTo(1)}
          />
        ) : null}
      </Card>

      <aside className="flex flex-col gap-4" aria-label="About verification">
        <Card className="flex flex-col gap-3">
          <h2 className="t-h4 text-ink">Why verify?</h2>
          <p className="t-body text-ink-muted">
            Verified suppliers appear in search with a trust badge and can quote on RFQs.
          </p>
          <div>
            <div className="t-small mb-1 flex justify-between text-ink-muted">
              <span id="reg-progress-label">Registration progress</span>
              <span>{completed} of 3 steps</span>
            </div>
            <div
              role="progressbar"
              aria-labelledby="reg-progress-label"
              aria-valuemin={0}
              aria-valuemax={3}
              aria-valuenow={completed}
              aria-valuetext={`${completed} of 3 steps saved`}
              className="h-2 overflow-hidden rounded-pill bg-neutral-100"
            >
              <div
                className="h-full rounded-pill bg-brand-orange"
                style={{ width: `${(completed / 3) * 100}%` }}
              />
            </div>
          </div>
        </Card>
        <Card className="flex flex-col gap-2">
          <h2 className="t-h4 text-ink">Documents you will need</h2>
          <ul className="t-body flex list-disc flex-col gap-1 pl-5 text-ink-muted">
            <li>Trade License</li>
            <li>TIN / BIN certificate</li>
            <li>Ownership proof</li>
            <li>Factory photos or lease</li>
            <li>Export Registration Certificate (ERC), for Verified Exporter</li>
          </ul>
          <Link
            href="/legal/verification-criteria"
            className="t-body mt-1 inline-flex min-h-11 items-center rounded-sm text-brand-orange-ink underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent md:min-h-8"
          >
            Read the Verification Criteria
          </Link>
        </Card>
      </aside>
    </div>
  );
}

/** Spec 05 §1 registration success: welcome + next step (Verification Center). */
function Completed({
  result,
  headingRef,
}: {
  result: CompletionResult;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const name = result.onboarding.company.brandName ?? result.onboarding.company.legalName;
  const sub = result.submitted;
  return (
    <Card tone="cool" className="flex flex-col gap-4 md:p-8" data-testid="registration-done">
      <Stepper steps={STEPS} current={STEPS.length} />
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-lg bg-success-strong-tint text-success-strong"
      >
        <CircleCheck size={24} />
      </span>
      <h2 ref={headingRef} tabIndex={-1} className="t-h2 text-ink outline-none">
        Welcome, {name}
      </h2>
      {sub ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="info" data-testid="registration-case-status">
              Submitted for review
            </Badge>
            <span className="t-body text-ink">
              Level requested: {levelLabel(sub.levelRequested)}
            </span>
          </div>
          <p className="t-body text-ink-muted">
            Our verification team is reviewing your documents. We&apos;ll notify you when there is a
            decision or if we need anything else.
          </p>
        </>
      ) : result.submitFailure ? (
        <InlineAlert
          tone="warning"
          title="Your registration is complete, but it wasn't submitted for review"
        >
          {describeFailure(result.submitFailure)} Open the Verification Center to upload what&apos;s
          missing and submit.
        </InlineAlert>
      ) : (
        <p className="t-body text-ink-muted">
          Next: complete verification to get the Verified badge and appear in search.
        </p>
      )}
      <div className="flex flex-col gap-3 md:flex-row">
        <Button asChild variant="primary" size="lg">
          <Link href="/supplier/verification" data-testid="registration-go-verification">
            Go to Verification Center
          </Link>
        </Button>
        <Button asChild variant="outline" size="lg">
          <Link href="/supplier">Go to Supplier Dashboard</Link>
        </Button>
      </div>
    </Card>
  );
}
