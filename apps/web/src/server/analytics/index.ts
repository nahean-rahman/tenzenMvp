// Product analytics for key actions (BR-MKT-03, BR-MKT-05; D-12, spec 13 "Analytics events fired for key actions").
//
// - PostHog through its HTTP capture API (`POST <host>/i/v0/e/`): no SDK, nothing added to the browser bundle, no
//   third-party script on any page (D-11 keeps GA4/Meta out; BR-MKT-01).
// - Sends ONLY when all of these hold (BR-MKT-03): `NEXT_PUBLIC_POSTHOG_KEY` is set, `MARKETING_MODE=test` and
//   `APP_ENV=staging`. Everywhere else, including production and every environment without a key, track() is a
//   no-op that performs no network call. PostHog itself is deferred by D-30, so today it is a no-op on staging too.
// - Events carry no personal data: distinct_id is the internal user UUID; properties are the event's own fixed values,
//   the actor's workspace kind and the environment. Never e-mail, names, company names, amounts or free text.
// - Fired by the route wrapper (server/http/route.ts) after a key action's handler succeeded, so a rolled-back write
//   never produces an event. Delivery is best effort: a 2 s timeout, failures are logged by event name only and never
//   reach the caller.
import { after } from "next/server";
import { getEnv, type Env } from "@/env";

/** The key actions of the four V1 journeys (spec 13 flows 1–4). Names are stable; add new ones here only. */
export const KEY_ACTION_EVENTS = [
  "buyer_onboarded", // ONB-01
  "inquiry_sent", // INQ-01
  "rfq_published", // RFQ-03
  "quotation_submitted", // SQT-05
  "quotation_accepted", // BQT-06
  "order_submitted", // ORD-03
  "order_accepted", // SORD-03
  "shipment_created", // SSHP-02
  "delivery_confirmed", // ORD-08
  "dispute_opened", // DSP-01
] as const;
export type KeyActionEvent = (typeof KEY_ACTION_EVENTS)[number];

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";
const TIMEOUT_MS = 2000;

type AnalyticsEnv = Pick<
  Env,
  "APP_ENV" | "MARKETING_MODE" | "NEXT_PUBLIC_POSTHOG_KEY" | "NEXT_PUBLIC_POSTHOG_HOST"
>;

/** BR-MKT-03: a PostHog test project on staging only, and only when configured. */
export function analyticsEnabled(env: AnalyticsEnv): boolean {
  return (
    Boolean(env.NEXT_PUBLIC_POSTHOG_KEY) &&
    env.MARKETING_MODE === "test" &&
    env.APP_ENV === "staging"
  );
}

export interface TrackInput {
  /** Internal user UUID (never an e-mail address or a name). */
  distinctId: string;
  /** Workspace kind of the actor, e.g. "buyer", "supplier", "staff". */
  workspace?: string | undefined;
}

export interface CaptureRequest {
  url: string;
  body: {
    api_key: string;
    event: KeyActionEvent;
    distinct_id: string;
    timestamp: string;
    properties: Record<string, string | boolean>;
  };
}

/** Builds the PostHog capture request; returns null when analytics are off (BR-MKT-03). */
export function buildCapture(
  event: KeyActionEvent,
  input: TrackInput,
  env: AnalyticsEnv,
  now: Date = new Date(),
): CaptureRequest | null {
  if (!analyticsEnabled(env) || !env.NEXT_PUBLIC_POSTHOG_KEY) return null;
  const host = (env.NEXT_PUBLIC_POSTHOG_HOST ?? DEFAULT_POSTHOG_HOST).replace(/\/+$/, "");
  const properties: Record<string, string | boolean> = {
    app_env: env.APP_ENV,
    marketing_mode: env.MARKETING_MODE,
    $process_person_profile: false,
  };
  if (input.workspace) properties.workspace = input.workspace;
  return {
    url: `${host}/i/v0/e/`,
    body: {
      api_key: env.NEXT_PUBLIC_POSTHOG_KEY,
      event,
      distinct_id: input.distinctId,
      timestamp: now.toISOString(),
      properties,
    },
  };
}

/** Sends one event. Never throws; resolves to whether a request was sent and accepted. */
export async function sendCapture(
  req: CaptureRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(req.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`[analytics] ${req.body.event} not accepted (HTTP ${res.status})`);
    return res.ok;
  } catch (e) {
    console.warn(
      `[analytics] ${req.body.event} not sent: ${e instanceof Error ? e.name : "error"}`,
    );
    return false;
  }
}

/**
 * Records a key action. No-op (no network, no work scheduled) unless analytics are enabled. Inside a Next.js request
 * the send runs after the response (`after()`), so it never delays or fails the user's action.
 */
export function track(
  event: KeyActionEvent,
  input: TrackInput,
  env: AnalyticsEnv = getEnv(),
): void {
  const req = buildCapture(event, input, env);
  if (!req) return;
  const send = () => sendCapture(req).then(() => undefined);
  try {
    after(send);
  } catch {
    void send(); // outside a request scope (scripts, tests)
  }
}
