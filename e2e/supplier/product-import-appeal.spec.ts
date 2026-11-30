import { expect, test } from "@playwright/test";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  SUP1001,
  SUPPLIER_OWNER,
  apiCreateCompleteProduct,
  apiUpload,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  jutebagsCategory,
  moderate,
  originHeader,
  pdfFile,
  pickOption,
  pngFile,
  signIn,
  signInFresh,
} from "./helpers";

const CSV = [
  "name,price_type,price_min,price_max,moq,unit,lead_time_days,currency",
  "Jute Door Mat (fictional),range,2.10,2.80,500,pc,25,USD",
  "Hessian Roll 60in (fictional),range,0.85,1.10,5000,yard,30,USD",
  ",range,1.00,2.00,100,pc,10,USD",
  "Jute Pouch (fictional),range,abc,1.20,1000,pc,20,USD",
].join("\r\n");
const csvFile = (body = CSV) => ({ name: "rupsha-catalog.csv", mimeType: "text/csv", buffer: Buffer.from(body) });

test.describe("@WF-042 CSV product import (FF_PRODUCT_CSV_IMPORT)", () => {
  test("@WF-042 the Owner gets the upload steps; the template needs a category first", async ({ page }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products/import");
    const screen = page.getByTestId("product-import");
    await expect(screen.getByRole("heading", { level: 1, name: "Bulk Product Upload" })).toBeVisible();
    await expect(screen.getByTestId("import-template")).toHaveCount(0);
    const { top } = await (async () => {
      const tree = await (await page.request.get("/api/v1/categories?depth=1")).json();
      return { top: tree.items[0] as { id: string; name: string } };
    })();
    await pickOption(page, "Category for these products", top.name);
    await expect(screen.getByTestId("import-template")).toHaveAttribute(
      "href",
      `/api/v1/supplier/product-import-template?categoryId=${top.id}`,
    );
    const tpl = await page.request.get(`/api/v1/supplier/product-import-template?categoryId=${top.id}`);
    expect(tpl.status()).toBe(200);
    expect(await tpl.text()).toMatch(/^name,/);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  // BR-PRD-18 (backend d86b14b): a row is importable only if it passes the full submit validation (description,
  // lead time, >= 3 images given as upload ids in the `images` column); valid rows are created in Pending Review.
  test("@WF-042 journey: upload a CSV with row errors, then import the valid rows into Pending Review", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pimport", level: "verified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/import");
    const images = async () => {
      const ids: string[] = [];
      for (let n = 1; n <= 3; n++) ids.push(await apiUpload(page, "product_image", pngFile(`row-${n}.png`)));
      return ids.join(";");
    };
    const csv = [
      "name,description,images,price_type,price_min,price_max,moq,unit,lead_time_days,currency",
      `Jute Door Mat (fictional),Coir-backed jute door mat,"${await images()}",range,2.10,2.80,500,pc,25,USD`,
      `Hessian Roll 60in (fictional),Natural hessian roll,"${await images()}",range,0.85,1.10,5000,pc,30,USD`,
      ",No name,,range,1.00,2.00,100,pc,10,USD",
      "Jute Pouch (fictional),Small pouch,,range,abc,1.20,1000,pc,20,USD",
      "Jute Runner (fictional),Table runner without images,,range,1.00,1.40,300,pc,20,USD",
    ].join("\r\n");
    await pickOption(page, "Category for these products", /Jute Bags$/);
    await page.getByTestId("import-upload").locator('input[type="file"]').setInputFiles(csvFile(csv));
    const results = page.getByTestId("import-results");
    await expect(results).toHaveAttribute("data-status", "ready");
    await expect(results.getByTestId("import-valid")).toContainText("2");
    await expect(results.getByTestId("import-invalid")).toContainText("3");
    await expect(results.getByTestId("import-total")).toContainText("5");
    const rows = results.getByTestId("import-error-row");
    await expect(rows.filter({ hasText: "name" }).first()).toContainText("3");
    await expect(rows.filter({ hasText: "price_min" })).toHaveCount(1);
    // The row that is a valid draft but has no images is skipped (BR-PRD-18).
    await expect(rows.filter({ hasText: "images" }).first()).toContainText("5");
    await expect(results.getByRole("button", { name: "Download Error Report" })).toBeVisible();
    await expectNoAxeViolations(page);
    await results.getByTestId("import-commit").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Import Products" }).click();
    await expect(results).toHaveAttribute("data-status", "committed");
    const created = results.getByTestId("import-created").getByRole("link");
    await expect(created).toHaveCount(2);
    const list = await (await page.request.get(`/api/v1/supplier/products?status=pending_review&categoryId=${sub.id}`)).json();
    expect(list.items.map((i: { name: string }) => i.name).sort()).toEqual([
      "Hessian Roll 60in (fictional)",
      "Jute Door Mat (fictional)",
    ]);
    const drafts = await (await page.request.get(`/api/v1/supplier/products?status=draft&categoryId=${sub.id}`)).json();
    expect(drafts.items).toHaveLength(0);
  });

  test("@WF-042 an unverified supplier can't import (rows would go straight to review, BR-PRD-17)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pimport-unverified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/import");
    const uploadId = await apiUpload(page, "product_import_csv", csvFile("name,moq,unit\r\nJute Bag (fictional),10,pc\r\n"));
    const res = await page.request.post("/api/v1/supplier/product-imports", {
      headers: originHeader(page),
      data: { uploadId, categoryId: sub.id },
    });
    expect(res.status(), await res.text()).toBe(403);
  });

  test("@WF-042 a file without a name column fails as a whole; a non-CSV file is refused", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pimport-bad", level: "verified" });
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/import");
    await pickOption(page, "Category for these products", /Jute Bags$/);
    const input = page.getByTestId("import-upload").locator('input[type="file"]');
    await input.setInputFiles(pdfFile("catalog.pdf"));
    await expect(page.getByTestId("import-upload")).toContainText("Unsupported type");
    await input.setInputFiles(csvFile("title,price\r\nBag,1\r\n"));
    const results = page.getByTestId("import-results");
    await expect(results).toHaveAttribute("data-status", "failed");
    await expect(results).toContainText("The file can't be imported");
    await expect(results.getByRole("button", { name: "Upload a Corrected File" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("@WF-042 Sales and Viewer are denied the import (page and API)", async ({ page }) => {
    await signIn(page, SUP1001.sales);
    await page.goto("/supplier/products/import");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("product-import")).toHaveCount(0);
    const tree = await (await page.request.get("/api/v1/categories?depth=1")).json();
    expect(
      (await page.request.get(`/api/v1/supplier/product-import-template?categoryId=${tree.items[0].id}`)).status(),
    ).toBe(403);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-043 moderation appeal (FF_MODERATION_APPEALS)", () => {
  test("@WF-043 journey: read the rejection, appeal with a document → back in review", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pappeal", level: "verified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    const id = await apiCreateCompleteProduct(page, sub.id, "Branded Jute Tote (fictional)");
    const sent = await page.request.post(`/api/v1/supplier/products/${id}/submit`, { headers: originHeader(page), data: {} });
    expect(sent.status(), await sent.text()).toBe(200);
    await moderate(id, "rejected", "ip_concern", "Images show a third-party brand logo.");

    await page.goto(`/supplier/products/${id}`);
    const card = page.getByTestId("product-moderation");
    await expect(card).toContainText("Brand or intellectual property concern");
    await expect(card).toContainText("Images show a third-party brand logo.");
    await card.getByTestId("product-appeal-link").click();
    await expect(page).toHaveURL(new RegExp(`/supplier/products/${id}/appeal$`));

    const screen = page.getByTestId("product-appeal");
    await expect(screen.getByTestId("appeal-reason")).toHaveText("Brand or intellectual property concern");
    await expect(screen.getByTestId("appeal-history")).toContainText("Rejected by moderation");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    // Choosing "fix" offers the editor instead.
    await pickOption(page, "What do you want to do?", "Fix the listing and resubmit");
    await expect(screen.getByRole("link", { name: "Edit Listing" })).toHaveAttribute(
      "href",
      `/supplier/products/${id}/edit`,
    );
    await pickOption(page, "What do you want to do?", "Appeal the decision");
    const f = screen.getByTestId("appeal-form");
    await f.getByTestId("appeal-message").fill("Too short");
    await f.getByTestId("appeal-submit").click();
    await expect(f.getByText("Explain the appeal in at least 10 characters.")).toBeVisible();
    await expect(f.getByTestId("appeal-message")).toBeFocused();
    await f.getByTestId("appeal-message").fill("The logo belongs to our buyer; their authorization letter is attached.");
    await f.locator('input[type="file"]').setInputFiles(pdfFile("authorization-letter.pdf"));
    await expect(f.getByText("authorization-letter.pdf uploaded")).toBeAttached();
    await f.getByTestId("appeal-submit").click();
    await expect(screen.getByTestId("appeal-done")).toContainText("Appeal submitted");
    const p = await (await page.request.get(`/api/v1/supplier/products/${id}`)).json();
    expect(p.status).toBe("pending_review");
    await expect(screen.getByTestId("appeal-history")).toContainText("Appeal submitted");
    await expectNoAxeViolations(page);
  });

  test("@WF-043 an appeal isn't offered without the right or while one is open", async ({ page }) => {
    // PRD-6304 (seed) already has an open appeal; the Viewer can't appeal at all.
    await signIn(page, SUP1001.viewer);
    await page.goto("/supplier/products/PRD-6304/appeal");
    await expect(page.getByTestId("appeal-decision")).toBeVisible();
    await expect(page.getByTestId("appeal-unavailable")).toBeVisible();
    await expect(page.getByTestId("appeal-form")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.context().clearCookies();
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/supplier/products/PRD-6304/appeal");
    await expect(page.getByTestId("appeal-form")).toHaveCount(0);
    await page.goto("/supplier/products/PRD-6307/appeal"); // another company's product
    await expect(page.getByTestId("product-not-found")).toBeVisible();
  });
});
