// D-31 B-17 (BR-FIN-07 approved): WF-075 `/admin/settings/marketplace` "Fees & approvals". With FF_PLATFORM_FEE on the
// platform fee (0 % in V1) is editable by Finance (and Super Admin) through SET-02, validated (0–100, two decimals) and
// audited; the $50,000 second-approval threshold stays fixed. The test switches the flag on for its run and restores
// the earlier flag row and setting afterwards (the server reads flags with a 10 s cache, so the page is polled).
import { expect, test } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { expectNoHorizontalOverflow } from "../shell/helpers";
import { token } from "../security/m5-fixtures";

test.afterAll(async () => releaseStaffFixtures());

const KEY = "fees.platform_fee_percent";
const FLAG = "FF_PLATFORM_FEE";

test.describe("@WF-075 platform fee setting (B-17)", () => {
  test("@WF-075 Finance edits the platform fee with FF_PLATFORM_FEE on: invalid values are refused, 2.5 % is saved and audited, then set back to 0", async ({
    page,
  }, info) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.skip(REMOTE, NEEDS_DB);
    test.skip(info.project.name !== "chromium-1280", "changes a shared platform setting: runs once");
    test.setTimeout(150_000);
    await isolateClient(page);
    const flagBefore = await db.featureFlag.findUnique({ where: { key: FLAG } });
    const settingBefore = await db.systemSetting.findUnique({ where: { key: KEY } });
    await db.featureFlag.upsert({ where: { key: FLAG }, create: { key: FLAG, enabled: true }, update: { enabled: true } });
    try {
      const fin = await enrolledStaffSession(page, ["finance"], `wf075-fee-${token().slice(0, 4)}`);
      const row = page.getByTestId(`setting-${KEY}`);
      await expect(async () => {
        await page.goto("/admin/settings/marketplace");
        await expect(row).toHaveAttribute("data-editable", "true", { timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const threshold = page.getByTestId("setting-finance.second_approval_threshold_usd");
      await expect(threshold).toHaveAttribute("data-editable", "false");

      const input = row.getByTestId(`setting-input-${KEY}`);
      await expect(input).toHaveValue("0");
      await input.fill("2.555");
      await page.getByTestId("settings-fees-save").click();
      await expect(row).toContainText("Enter a percentage from 0 to 100 with at most two decimals.");

      await input.fill("2.5");
      await page.getByTestId("settings-fees-save").click();
      await expect(page.getByText("Fees & approvals saved")).toBeVisible();
      await expect.poll(async () => (await db.systemSetting.findUnique({ where: { key: KEY } }))?.value).toBe(2.5);
      await expect
        .poll(async () => db.auditLog.count({ where: { actorId: fin.id, action: "system_setting.updated" } }))
        .toBeGreaterThanOrEqual(1);
      await expectNoHorizontalOverflow(page);

      // Back to the V1 value.
      await page.reload();
      await expect(row.getByTestId(`setting-input-${KEY}`)).toHaveValue("2.5");
      await row.getByTestId(`setting-input-${KEY}`).fill("0");
      await page.getByTestId("settings-fees-save").click();
      await expect(page.getByText("Fees & approvals saved")).toBeVisible();
      await expect.poll(async () => (await db.systemSetting.findUnique({ where: { key: KEY } }))?.value).toBe(0);
    } finally {
      if (settingBefore) await db.systemSetting.update({ where: { key: KEY }, data: { value: settingBefore.value ?? 0 } });
      else await db.systemSetting.deleteMany({ where: { key: KEY } });
      if (flagBefore) await db.featureFlag.update({ where: { key: FLAG }, data: { enabled: flagBefore.enabled } });
      else await db.featureFlag.deleteMany({ where: { key: FLAG } });
    }
  });
});
