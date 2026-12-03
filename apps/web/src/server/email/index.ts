// Email service. Drivers:
// - `outbox`: stores the message in `email_outbox` and sends nothing. Used whenever EMAIL_PROVIDER_API_KEY is
//   absent, and ALWAYS in development and test.
// - `resend`: sends through the Resend HTTP API. On staging every message is redirected to
//   EMAIL_SANDBOX_REDIRECT (it refuses to send when that is missing). It refuses in development and test.
// No real customer email ever leaves staging (CLAUDE.md hard limits, ADR-002).
import { getEnv, type Env } from "@/env";
import { db } from "../db";
import { now } from "../clock";
import type { RenderedEmail } from "./templates";

export * from "./templates";

export interface OutgoingEmail extends RenderedEmail {
  to: string;
}

export interface EmailResult {
  driver: "outbox" | "resend";
  outboxId: string;
  deliveredTo: string;
}

export interface EmailDriver {
  readonly name: "outbox" | "resend";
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

export function createResendDriver(
  env: Pick<Env, "APP_ENV" | "EMAIL_SANDBOX_REDIRECT" | "EMAIL_PROVIDER_API_KEY" | "EMAIL_FROM">,
  fetchImpl: typeof fetch = fetch,
): EmailDriver {
  return {
    name: "resend",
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
          html: htmlBanner + msg.html,
          text: banner + msg.text,
          template: msg.template,
          status: "queued",
          attempts: 1,
        },
        select: { id: true },
      });
      try {
        const res = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.EMAIL_PROVIDER_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: env.EMAIL_FROM ?? "Tenzen.shop <no-reply@tenzen.shop>",
            to: [deliveredTo],
            subject: msg.subject,
            html: htmlBanner + msg.html,
            text: banner + msg.text,
          }),
        });
        if (!res.ok) throw new Error(`Resend responded ${res.status}`);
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
      return { driver: "resend", outboxId: row.id, deliveredTo };
    },
  };
}

export function selectEmailDriver(env: Env = getEnv()): EmailDriver {
  if (env.APP_ENV === "development" || env.APP_ENV === "test") return outboxDriver;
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
