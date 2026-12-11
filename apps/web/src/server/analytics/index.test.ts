// BR-MKT-03 (PostHog test project on staging only; no-op when not configured) and BR-MKT-05 (key actions fire events).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY_ACTION_EVENTS, analyticsEnabled, buildCapture, sendCapture, track } from "./index";

const on = {
  APP_ENV: "staging" as const,
  MARKETING_MODE: "test" as const,
  NEXT_PUBLIC_POSTHOG_KEY: "phc_test_project_key",
  NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com/",
};

afterEach(() => vi.unstubAllGlobals());

describe("analyticsEnabled (BR-MKT-03)", () => {
  it("is on only with a key, MARKETING_MODE=test and APP_ENV=staging", () => {
    expect(analyticsEnabled(on)).toBe(true);
    expect(analyticsEnabled({ ...on, NEXT_PUBLIC_POSTHOG_KEY: undefined })).toBe(false);
    expect(analyticsEnabled({ ...on, MARKETING_MODE: "off" })).toBe(false);
    expect(analyticsEnabled({ ...on, MARKETING_MODE: "live" })).toBe(false);
    for (const APP_ENV of ["development", "test", "production"] as const) {
      expect(analyticsEnabled({ ...on, APP_ENV })).toBe(false);
    }
  });
});

describe("buildCapture", () => {
  it("targets the PostHog capture API with the internal user id and no personal data", () => {
    const req = buildCapture(
      "order_accepted",
      { distinctId: "0195-user-uuid", workspace: "supplier" },
      on,
      new Date("2026-12-11T10:00:00Z"),
    );
    expect(req).toEqual({
      url: "https://eu.i.posthog.com/i/v0/e/",
      body: {
        api_key: "phc_test_project_key",
        event: "order_accepted",
        distinct_id: "0195-user-uuid",
        timestamp: "2026-12-11T10:00:00.000Z",
        properties: {
          app_env: "staging",
          marketing_mode: "test",
          $process_person_profile: false,
          workspace: "supplier",
        },
      },
    });
  });
  it("defaults the host and returns null when analytics are off", () => {
    expect(
      buildCapture(
        "inquiry_sent",
        { distinctId: "u" },
        { ...on, NEXT_PUBLIC_POSTHOG_HOST: undefined },
      )?.url,
    ).toBe("https://us.i.posthog.com/i/v0/e/");
    expect(
      buildCapture("inquiry_sent", { distinctId: "u" }, { ...on, APP_ENV: "production" }),
    ).toBeNull();
  });
});

describe("sendCapture and track", () => {
  const req = buildCapture("rfq_published", { distinctId: "u" }, on)!;
  it("POSTs JSON and never throws on a failed or refused request", async () => {
    const ok = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await expect(sendCapture(req, ok)).resolves.toBe(true);
    const [url, init] = ok.mock.calls[0]!;
    expect(url).toBe(req.url);
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(init.body as string)).toEqual(req.body);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(
      sendCapture(req, vi.fn().mockResolvedValue(new Response("", { status: 401 }))),
    ).resolves.toBe(false);
    await expect(
      sendCapture(req, vi.fn().mockRejectedValue(new TypeError("network"))),
    ).resolves.toBe(false);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("phc_test_project_key");
    warn.mockRestore();
  });
  it("is a no-op without configuration: no network call", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    track("dispute_opened", { distinctId: "u" }, { ...on, NEXT_PUBLIC_POSTHOG_KEY: undefined });
    track("dispute_opened", { distinctId: "u" }, { ...on, APP_ENV: "test" });
    expect(f).not.toHaveBeenCalled();
  });
  it("sends when enabled (outside a request scope it sends immediately)", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    track("dispute_opened", { distinctId: "u" }, on);
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
  });
});

describe("key actions are wired to their routes (BR-MKT-05)", () => {
  it("every key action event is declared by exactly one route, and only known events are used", () => {
    const root = resolve(__dirname, "../../app/api");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (n === "route.ts") files.push(p);
      }
    };
    walk(root);
    const used = files.flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/analyticsEvent: "([a-z_]+)"/g)].map((m) => m[1]),
    );
    expect([...used].sort()).toEqual([...KEY_ACTION_EVENTS].sort());
  });
});
