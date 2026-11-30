// QA (T1-32): spec 10 loading and error states for the verification console (WF-085, WF-062, WF-086, WF-088), which
// had no failure-path test. The failure is injected in the browser (page.route); server, session and data are real.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { REMOTE, NEEDS_STAFF_FIXTURE } from "../remote";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../shell/helpers";
import { makeCase } from "./helpers";

test.skip(REMOTE, NEEDS_STAFF_FIXTURE);

async function failRecover(
  page: Page,
  o: { path: string; api: RegExp; resource: string; recovered: () => Locator },
) {
  let fail = true;
  await page.route(o.api, (route) =>
    route.request().method() === "GET" && fail
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_qa_vstates" },
          }),
        })
      : route.fallback(),
  );
  await page.goto(o.path);
  const err = page.getByTestId("load-error").first();
  await expect(err, o.path).toContainText(`We couldn't load ${o.resource}`);
  await expect(err).toContainText("req_qa_vstates");
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
  fail = false;
  await err.getByRole("button", { name: "Try Again" }).click();
  await expect(o.recovered(), `${o.path} recovered`).toBeVisible();
  await expect(page.getByTestId("load-error")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
}

test("@WF-085 @WF-062 @WF-086 @WF-088 verification console screens show the error with reference and recover with Try Again", async ({
  page,
}) => {
  await isolateClient(page);
  await enrolledStaffSession(page, ["verification"], "vstates");
  const c = await makeCase({ tag: "vstates", status: "submitted" });
  await failRecover(page, {
    path: "/admin/verification",
    api: /\/api\/v1\/admin\/verification\/cases\?/,
    resource: "the verification queue",
    recovered: () => page.getByTestId("queue"),
  });
  await failRecover(page, {
    path: `/admin/verification/${c.caseId}`,
    api: new RegExp(`/api/v1/admin/verification/cases/${c.caseId}$`),
    resource: "this verification case",
    recovered: () => page.getByTestId("case-title"),
  });
  await failRecover(page, {
    path: `/admin/verification/${c.caseId}/review`,
    api: new RegExp(`/api/v1/admin/verification/cases/${c.caseId}$`),
    resource: "this verification case",
    recovered: () => page.getByRole("heading", { level: 1, name: "Company Verification Review" }),
  });
  await failRecover(page, {
    path: "/admin/verification/audit",
    api: /\/api\/v1\/admin\/verification\/audit/,
    resource: "the verification audit trail",
    recovered: () => page.getByRole("heading", { level: 1 }),
  });
});
