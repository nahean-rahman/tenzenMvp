import { expect, test } from "@playwright/test";

test("health endpoint reports db ok @smoke", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.status).toBe("ok");
  expect(body.db).toBe("ok");
  // HLTH-01 contract (docs/api/openapi.yaml components.schemas.Health): exactly these keys, nothing else leaks.
  expect(Object.keys(body).sort()).toEqual(["db", "status", "time", "version"]);
  expect(Number.isNaN(Date.parse(body.time))).toBe(false);
  expect(typeof body.version).toBe("string");
});

test("home renders and the site is noindex @smoke", async ({ page }) => {
  const res = await page.goto("/");
  expect(res?.headers()["x-robots-tag"]).toContain("noindex");
  expect(res?.headers()["x-powered-by"]).toBeUndefined();
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Source directly from verified Bangladeshi manufacturers",
    }),
  ).toBeVisible();
});

test("robots.txt disallows everything when noindex @smoke", async ({ request }) => {
  const res = await request.get("/robots.txt");
  expect(await res.text()).toMatch(/Disallow: \//);
});
