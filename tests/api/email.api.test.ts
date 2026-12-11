// Email drivers: outbox in development/test; Resend refuses in development/test and always redirects to
// EMAIL_SANDBOX_REDIRECT on staging (no real customer e-mail from staging).
import { afterAll, describe, expect, it } from "vitest";
import {
  EmailRefusedError,
  createResendDriver,
  notificationEmail,
  outboxDriver,
  resendRecipient,
  selectEmailDriver,
} from "../../apps/web/src/server/email";
import { parseEnv } from "../../apps/web/src/env";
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
});
