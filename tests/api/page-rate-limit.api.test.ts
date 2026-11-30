// Security review M2 M-2: the server-rendered catalog pages and /api/v1 share one `public-read` budget per client
// (120 per minute per IP for guests, per user when signed in). Real rate_limits table; the page side is the pure core
// the loaders call (`consumePublicPageRead`), with the request headers a page would see.
import { afterAll, describe, expect, it } from "vitest";
import { GET as categories } from "../../apps/web/src/app/api/v1/categories/route";
import { consumePublicPageRead } from "../../apps/web/src/server/http/page-rate-limit";
import { RATE_CLASSES } from "../../apps/web/src/server/http/rate-limit";
import { call, db, freshIp } from "./_helpers";

afterAll(async () => db.$disconnect());

const MAX = RATE_CLASSES["public-read"].max;

describe("M-2 public pages share the API's public-read budget", () => {
  it("page reads use up the budget the API then refuses (429), and vice versa", async () => {
    const ip = freshIp();
    const h = new Headers({ "x-forwarded-for": ip });
    for (let i = 0; i < MAX - 1; i++) {
      const d = await consumePublicPageRead(h, null, { appEnv: "staging" });
      expect(d?.allowed).toBe(true);
    }
    // The API's request is the 120th: still allowed.
    expect((await call(categories, "/api/v1/categories", { headers: { "x-forwarded-for": ip } })).status).toBe(200);
    // The next page request is the 121st: refused, as is the next API request.
    expect((await consumePublicPageRead(h, null, { appEnv: "staging" }))?.allowed).toBe(false);
    const api = await call(categories, "/api/v1/categories", { headers: { "x-forwarded-for": ip } });
    expect(api.status).toBe(429);
    // Another client is unaffected.
    const other = new Headers({ "x-forwarded-for": freshIp() });
    expect((await consumePublicPageRead(other, null, { appEnv: "staging" }))?.allowed).toBe(true);
  });

  it("a local test server does not count loopback clients but does count an isolated X-Forwarded-For client", async () => {
    expect(await consumePublicPageRead(new Headers({ "x-forwarded-for": "127.0.0.1" }), null, { appEnv: "test" })).toBeNull();
    const ip = freshIp();
    const d = await consumePublicPageRead(new Headers({ "x-forwarded-for": ip }), null, { appEnv: "test" });
    expect(d).toMatchObject({ allowed: true, remaining: MAX - 1 });
    expect(await db.rateLimit.count({ where: { key: `v1:public-read:ip:${ip}` } })).toBe(1);
  });
});
