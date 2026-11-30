import { describe, expect, it } from "vitest";
import * as fallback from "../../apps/web/src/app/api/[...path]/route";

// Unknown /api paths answer every method with the JSON 404 error model (Vercel otherwise returns HTML 200 for
// non-GET methods, found on the PR #5 preview by e2e/security/console-boundaries.spec.ts).
describe("/api catch-all", () => {
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const) {
    it(`${method} on an unknown API path is a JSON 404`, async () => {
      const req = new Request("http://localhost/api/v1/admin/impersonation", { method });
      const res = await fallback[method](req);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toMatch(/application\/json/);
      const body = await res.json();
      expect(body.error.code).toBe("NOT_FOUND");
      expect(body.error.requestId).toMatch(/^req_/);
    });
  }
});
