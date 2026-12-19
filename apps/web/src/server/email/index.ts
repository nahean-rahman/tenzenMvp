// Email service. Drivers:
// - `outbox`: stores the message in `email_outbox` and sends nothing. Used whenever EMAIL_PROVIDER_API_KEY is
//   absent, and ALWAYS in development and test.
// - `resend` / `brevo`: sends through the Resend or Brevo HTTP API (EMAIL_PROVIDER, default resend; founder chose Brevo
//   for production on 20 Dec 2026 because tenzen.shop is already a verified Brevo sender). On staging every message is redirected to
//   EMAIL_SANDBOX_REDIRECT (it refuses to send when that is missing). It refuses in development and test.
// No real customer email ever leaves staging (CLAUDE.md hard limits, ADR-002).
// Production (soft launch, 18 Dec 2026): never the outbox (env.ts requires the provider key, so a missing key fails
// the deployment instead of silently queueing sign-up codes); each send has a 10 s timeout, one retry on 429/5xx or a
// network error, and an Idempotency-Key; the stored outbox row keeps the metadata but not the body, because bodies
// carry live OTPs, reset links and invite tokens (security review S-02).
import { getEnv, type Env } from "@/env";
import { db } from "../db";
import { now } from "../clock";
import type { RenderedEmail } from "./templates";

export * from "./templates";

export interface OutgoingEmail extends RenderedEmail {
  to: string;
}

export interface EmailResult {
  driver: EmailDriverName;
  outboxId: string;
  deliveredTo: string;
}

export type EmailDriverName = "outbox" | "resend" | "brevo";

export interface EmailDriver {
  readonly name: EmailDriverName;
  send(msg: OutgoingEmail): Promise<EmailResult>;
}

export class EmailRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailRefusedError";
  }
}

export const outboxDriver: EmailDriver = {
  name: "outbox",
  async send(msg) {
    const row = await db().emailOutbox.create({
      data: {
        toEmail: msg.to,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        template: msg.template,
        status: "queued",
      },
      select: { id: true },
    });
    return { driver: "outbox", outboxId: row.id, deliveredTo: msg.to };
  },
};

/** Exposed for tests: the recipient Resend will actually receive for a given environment. */
export function resendRecipient(env: Pick<Env, "APP_ENV" | "EMAIL_SANDBOX_REDIRECT">, to: string): string {
  if (env.APP_ENV === "development" || env.APP_ENV === "test") {
    throw new EmailRefusedError(`The resend driver is disabled when APP_ENV=${env.APP_ENV}.`);
  }
  if (env.APP_ENV === "staging") {
    if (!env.EMAIL_SANDBOX_REDIRECT) {
      throw new EmailRefusedError("EMAIL_SANDBOX_REDIRECT is required to send email from staging.");
    }
    return env.EMAIL_SANDBOX_REDIRECT;
  }
  return to;
}

/** Outbox bodies are kept outside production only (staging e2e reads them); production stores metadata only. */
export const PRODUCTION_BODY_PLACEHOLDER = "[not stored in production]";
const storedBody = (env: Pick<Env, "APP_ENV">, body: string) => (env.APP_ENV === "production" ? PRODUCTION_BODY_PLACEHOLDER : body);

const SEND_TIMEOUT_MS = 10_000;
const retryable = (status: number) => status === 429 || status >= 500;

const DEFAULT_FROM = "Tenzen.shop <no-reply@tenzen.shop>";

/** Splits `Name <addr@x>` (or a bare address) for providers that take the sender as an object. */
export function parseSender(from: string): { name?: string; email: string } {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  if (!m) return { email: from.trim() };
  const name = m[1]!.replace(/^"|"$/g, "").trim();
  return name ? { name, email: m[2]!.trim() } : { email: m[2]!.trim() };
}

interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Exposed for tests: the HTTP request each provider receives for one message. */
export function providerRequest(
  provider: "resend" | "brevo",
  apiKey: string,
  from: string,
  m: { to: string; subject: string; html: string; text: string; idempotencyKey: string },
): ProviderRequest {
  if (provider === "brevo") {
    return {
      url: "https://api.brevo.com/v3/smtp/email",
      headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        sender: parseSender(from),
        to: [{ email: m.to }],
        subject: m.subject,
        htmlContent: m.html,
        textContent: m.text,
        headers: { "X-Tenzen-Outbox-Id": m.idempotencyKey },
      }),
    };
  }
  return {
    url: "https://api.resend.com/emails",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      // The outbox row id makes a retry safe: Resend sends one message per key.
      "Idempotency-Key": m.idempotencyKey,
    },
    body: JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
  };
}

export function createResendDriver(
  env: Pick<Env, "APP_ENV" | "EMAIL_SANDBOX_REDIRECT" | "EMAIL_PROVIDER_API_KEY" | "EMAIL_FROM"> & {
    EMAIL_PROVIDER?: "resend" | "brevo";
  },
  fetchImpl: typeof fetch = fetch,
): EmailDriver {
  const provider = env.EMAIL_PROVIDER ?? "resend";
  return {
    name: provider,
    async send(msg) {
      const deliveredTo = resendRecipient(env, msg.to);
      if (!env.EMAIL_PROVIDER_API_KEY) throw new EmailRefusedError("Email provider is not configured.");
      const redirected = deliveredTo !== msg.to;
      const banner = redirected ? `[Staging sandbox] Original recipient: ${msg.to}\n\n` : "";
      const htmlBanner = redirected
        ? `<p style="background:#fff4ce;padding:8px">[Staging sandbox] Original recipient: ${msg.to.replace(/[<>&"]/g, "")}</p>`
        : "";
      const row = await db().emailOutbox.create({
        data: {
          toEmail: deliveredTo,
          subject: msg.subject,
          html: storedBody(env, htmlBanner + msg.html),
          text: storedBody(env, banner + msg.text),
          template: msg.template,
          status: "queued",
          attempts: 1,
        },
        select: { id: true },
      });
      const req = providerRequest(provider, env.EMAIL_PROVIDER_API_KEY, env.EMAIL_FROM ?? DEFAULT_FROM, {
        to: deliveredTo,
        subject: msg.subject,
        html: htmlBanner + msg.html,
        text: banner + msg.text,
        idempotencyKey: row.id,
      });
      const attempt = () =>
        fetchImpl(req.url, {
          method: "POST",
          headers: req.headers,
          body: req.body,
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
      try {
        let res: Response;
        let attempts = 1;
        try {
          res = await attempt();
        } catch {
          attempts = 2;
          res = await attempt();
        }
        if (attempts === 1 && retryable(res.status)) {
          attempts = 2;
          res = await attempt();
        }
        if (attempts === 2) await db().emailOutbox.update({ where: { id: row.id }, data: { attempts: 2 } });
        if (!res.ok) throw new Error(`${provider === "brevo" ? "Brevo" : "Resend"} responded ${res.status}`);
        await db().emailOutbox.update({
          where: { id: row.id },
          data: { status: "sent", sentAt: now() },
        });
      } catch (e) {
        await db().emailOutbox.update({
          where: { id: row.id },
          data: { status: "failed", error: e instanceof Error ? e.message.slice(0, 500) : "send failed" },
        });
        throw e;
      }
      return { driver: provider, outboxId: row.id, deliveredTo };
    },
  };
}

export function selectEmailDriver(env: Env = getEnv()): EmailDriver {
  if (env.APP_ENV === "development" || env.APP_ENV === "test") return outboxDriver;
  if (env.APP_ENV === "production") {
    // parseEnv already refuses a production deployment without these; never fall back to the outbox silently.
    if (!env.EMAIL_PROVIDER_API_KEY || !env.EMAIL_FROM) throw new EmailRefusedError("Production email provider is not configured.");
    return createResendDriver(env);
  }
  if (!env.EMAIL_PROVIDER_API_KEY) return outboxDriver;
  // Staging with a provider key but no sandbox redirect: keep auth flows working through the
  // outbox instead of refusing every send. Real delivery needs EMAIL_SANDBOX_REDIRECT.
  if (env.APP_ENV === "staging" && !env.EMAIL_SANDBOX_REDIRECT) return outboxDriver;
  return createResendDriver(env);
}

export async function sendEmail(msg: OutgoingEmail): Promise<EmailResult> {
  return selectEmailDriver().send(msg);
}

/**
 * Sends several messages (T4-F1, ADR-010 item 8). The outbox driver stores them with ONE `createMany`; the Resend driver
 * sends them one by one. A failed message is reported to `onError` and does not stop the others (a failed outbox write
 * fails the whole batch, reported once).
 */
export async function sendEmails(msgs: readonly OutgoingEmail[], onError: (err: unknown) => void): Promise<void> {
  if (!msgs.length) return;
  const driver = selectEmailDriver();
  if (driver.name === "outbox") {
    try {
      await db().emailOutbox.createMany({
        data: msgs.map((m) => ({ toEmail: m.to, subject: m.subject, html: m.html, text: m.text, template: m.template, status: "queued" as const })),
      });
    } catch (err) {
      onError(err);
    }
    return;
  }
  for (const m of msgs) {
    try {
      await driver.send(m);
    } catch (err) {
      onError(err);
    }
  }
}
