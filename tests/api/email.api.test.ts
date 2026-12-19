// Email drivers: outbox in development/test; Resend refuses in development/test and always redirects to
// EMAIL_SANDBOX_REDIRECT on staging (no real customer e-mail from staging).
import { afterAll, describe, expect, it } from "vitest";
import {
  EmailRefusedError,
  createResendDriver,
  parseSender,
  notificationEmail,
  outboxDriver,
  PRODUCTION_BODY_PLACEHOLDER,
  resendRecipient,
  selectEmailDriver,
} from "../../apps/web/src/server/email";
import { parseEnv, type Env } from "../../apps/web/src/env";
import { db } from "./_helpers";

afterAll(async () => db.$disconnect());

const msg = { to: "customer@example.test", ...notificationEmail({ title: "Order accepted", body: "ORD-24018 <b>x</b>", url: "/buyer/orders" }) };

describe("email drivers", () => {
  it("test env always uses the outbox, even with a provider key", async () => {
    expect(selectEmailDriver(parseEnv({ APP_ENV: "test", DATABASE_URL: process.env.DATABASE_URL, EMAIL_PROVIDER_API_KEY: "re_test_dummy" })).name).toBe("outbox");
    const r = await outboxDriver.send(msg);
    const row = await db.emailOutbox.findUniqueOrThrow({ where: { id: r.outboxId } });
    expect(row).toMatchObject({ toEmail: "customer@example.test", status: "queued", template: "notification" });
    expect(row.html).toContain("ORD-24018 &lt;b&gt;x&lt;/b&gt;");
  });

  it("resend refuses in development/test and without a sandbox address on staging", () => {
    expect(() => resendRecipient({ APP_ENV: "development" }, "a@example.test")).toThrow(EmailRefusedError);
    expect(() => resendRecipient({ APP_ENV: "test" }, "a@example.test")).toThrow(EmailRefusedError);
    expect(() => resendRecipient({ APP_ENV: "staging" }, "a@example.test")).toThrow(/EMAIL_SANDBOX_REDIRECT/);
    expect(resendRecipient({ APP_ENV: "staging", EMAIL_SANDBOX_REDIRECT: "qa@example.test" }, "a@example.test")).toBe("qa@example.test");
  });

  it("staging redirects every message to the sandbox address and records it", async () => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const driver = createResendDriver(
      { APP_ENV: "staging", EMAIL_SANDBOX_REDIRECT: "qa@example.test", EMAIL_PROVIDER_API_KEY: "re_test_dummy", EMAIL_FROM: "Tenzen <no-reply@example.test>" },
      fakeFetch,
    );
    const r = await driver.send(msg);
    expect(r.deliveredTo).toBe("qa@example.test");
    expect(sent[0]!.body.to).toEqual(["qa@example.test"]);
    expect(String(sent[0]!.body.text)).toContain("Original recipient: customer@example.test");
    expect((await db.emailOutbox.findUniqueOrThrow({ where: { id: r.outboxId } })).status).toBe("sent");
  });

  it("staging without a provider key falls back to the outbox driver", () => {
    expect(
      selectEmailDriver(parseEnv({ APP_ENV: "staging", DATABASE_URL: "postgresql://x@localhost/y", AUTH_SECRET: "s".repeat(40), CRON_SECRET: "c".repeat(40), BANK_DETAILS_ENCRYPTION_KEY: "b".repeat(40) })).name,
    ).toBe("outbox");
  });

  it("staging with a provider key uses the outbox until EMAIL_SANDBOX_REDIRECT is set, then resend", () => {
    const base = { APP_ENV: "staging", DATABASE_URL: "postgresql://x@localhost/y", AUTH_SECRET: "s".repeat(40), CRON_SECRET: "c".repeat(40), BANK_DETAILS_ENCRYPTION_KEY: "b".repeat(40), EMAIL_PROVIDER_API_KEY: "re_test_dummy" };
    expect(selectEmailDriver(parseEnv(base)).name).toBe("outbox");
    expect(selectEmailDriver(parseEnv({ ...base, EMAIL_SANDBOX_REDIRECT: "delivered@resend.dev" })).name).toBe("resend");
  });

  it("sends with an Idempotency-Key and a timeout, and retries once on 429/5xx or a network error", async () => {
    const calls: RequestInit[] = [];
    const replies: (number | "network")[] = [503, 200];
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      calls.push(init);
      const next = replies.shift();
      if (next === "network") throw new TypeError("fetch failed");
      return new Response("{}", { status: next ?? 200 });
    }) as unknown as typeof fetch;
    const env = { APP_ENV: "staging", EMAIL_SANDBOX_REDIRECT: "qa@example.test", EMAIL_PROVIDER_API_KEY: "re_test_dummy", EMAIL_FROM: "Tenzen <no-reply@example.test>" } as const;
    const r = await createResendDriver(env, fakeFetch).send(msg);
    expect(calls).toHaveLength(2);
    const headers = calls[0]!.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe(r.outboxId);
    expect((calls[1]!.headers as Record<string, string>)["Idempotency-Key"]).toBe(r.outboxId);
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);
    expect(await db.emailOutbox.findUniqueOrThrow({ where: { id: r.outboxId } })).toMatchObject({ status: "sent", attempts: 2 });

    replies.push("network", 200);
    calls.length = 0;
    await createResendDriver(env, fakeFetch).send(msg);
    expect(calls).toHaveLength(2);

    // A 4xx is not retried and marks the row failed.
    replies.push(422);
    calls.length = 0;
    await expect(createResendDriver(env, fakeFetch).send(msg)).rejects.toThrow(/Resend responded 422/);
    expect(calls).toHaveLength(1);
  });

  it("production sends to the real recipient but never stores the body (S-02) and never falls back to the outbox (S-03)", async () => {
    const fakeFetch = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const r = await createResendDriver(
      { APP_ENV: "production", EMAIL_PROVIDER_API_KEY: "re_test_dummy", EMAIL_FROM: "Tenzen <no-reply@example.test>" },
      fakeFetch,
    ).send(msg);
    expect(r.deliveredTo).toBe("customer@example.test");
    const row = await db.emailOutbox.findUniqueOrThrow({ where: { id: r.outboxId } });
    expect(row).toMatchObject({ status: "sent", html: PRODUCTION_BODY_PLACEHOLDER, text: PRODUCTION_BODY_PLACEHOLDER, template: "notification" });
    const prodWithoutKey = { APP_ENV: "production" } as unknown as Env;
    expect(() => selectEmailDriver(prodWithoutKey)).toThrow(EmailRefusedError);
    expect(selectEmailDriver({ APP_ENV: "production", EMAIL_PROVIDER_API_KEY: "k", EMAIL_FROM: "f@example.test" } as unknown as Env).name).toBe("resend");
  });

  it("Brevo (EMAIL_PROVIDER=brevo): posts to the Brevo API with the api-key header and a sender object, same retry and outbox rules", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch;
    const r = await createResendDriver(
      { APP_ENV: "production", EMAIL_PROVIDER: "brevo", EMAIL_PROVIDER_API_KEY: "xkeysib-test-dummy", EMAIL_FROM: "Tenzen.shop <no-reply@example.test>" },
      fakeFetch,
    ).send(msg);
    expect(r.driver).toBe("brevo");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.brevo.com/v3/smtp/email");
    expect((calls[0]!.init.headers as Record<string, string>)["api-key"]).toBe("xkeysib-test-dummy");
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body).toMatchObject({ sender: { name: "Tenzen.shop", email: "no-reply@example.test" }, to: [{ email: "customer@example.test" }], subject: msg.subject });
    expect(await db.emailOutbox.findUniqueOrThrow({ where: { id: r.outboxId } })).toMatchObject({ status: "sent", html: PRODUCTION_BODY_PLACEHOLDER });
    expect(parseSender("no-reply@example.test")).toEqual({ email: "no-reply@example.test" });
    expect(selectEmailDriver({ APP_ENV: "production", EMAIL_PROVIDER: "brevo", EMAIL_PROVIDER_API_KEY: "k", EMAIL_FROM: "f@example.test" } as unknown as Env).name).toBe("brevo");
  });
});
