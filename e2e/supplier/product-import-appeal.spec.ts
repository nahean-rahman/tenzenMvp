import { expect, test } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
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

// Own client IP per test (QA, M2 regression): the per-IP rate classes otherwise couple parallel tests.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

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

  // S1/S2 (QA M1): the supplier gets the `images` references from the screen itself (UPL-01/02, product_image), and
  // the report shows warnings (an ignored unknown column) and each error row's product name.
  test("@WF-042 journey: upload images on the screen, paste their references into the CSV and import; warnings and product names", async ({
    page,
    context,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const s = await createSupplier({ tag: "pimport-images", level: "verified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/import");
    // The usual order: pick the category (template), upload the photos, fill the CSV, upload it.
    await pickOption(page, "Category for these products", /Jute Bags$/);
    const panel = page.getByTestId("import-images");
    await expect(panel.getByRole("heading", { name: "Upload product images" })).toBeVisible();
    await expect(panel.getByText("No images uploaded yet")).toBeVisible();
    await expect(panel.getByTestId("import-images-copy-all")).toHaveCount(0);

    const input = panel.getByTestId("import-images-upload").locator('input[type="file"]');
    // A non-image is refused before upload (client rule, same as the product form).
    await input.setInputFiles(pdfFile("not-a-photo.pdf"));
    await expect(panel.getByTestId("import-images-upload")).toContainText("Unsupported type");
    await expect(panel.getByTestId("import-image-ref")).toHaveCount(0);

    // Row 1: three photos → three references, then "Copy All for One Row".
    await input.setInputFiles([pngFile("mat-1.png"), pngFile("mat-2.png"), pngFile("wrong-photo.png")]);
    await expect(panel.getByTestId("import-image-ref")).toHaveCount(3);
    // Removing a file from the upload list removes its reference.
    await panel.getByRole("button", { name: "Remove wrong-photo.png" }).click();
    await expect(panel.getByTestId("import-image-ref")).toHaveCount(2);
    await expect(panel.getByTestId("import-image-refs")).not.toContainText("wrong-photo.png");
    await expect(panel.getByTestId("import-images-short")).toContainText("Add 1 more image");
    await input.setInputFiles(pngFile("mat-3.png"));
    await expect(panel.getByTestId("import-image-ref")).toHaveCount(3);
    await expect(panel.getByTestId("import-images-short")).toHaveCount(0);
    const ids = await panel.getByTestId("import-image-ref-id").allTextContents();
    for (const id of ids) expect(id.trim()).toMatch(/^[0-9a-f-]{36}$/);
    await expect(panel.getByTestId("import-image-ref").first()).toContainText("mat-1.png");
    const row1 = await panel.getByTestId("import-images-row-value").inputValue();
    expect(row1.split(";").sort()).toEqual(ids.map((x) => x.trim()).sort());
    await panel.getByTestId("import-images-copy-all").click();
    await expect(page.getByText("References for one row copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(row1);
    await panel.getByRole("button", { name: "Copy the reference for mat-2.png" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ids[1]!.trim());
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Row 2: clear the list, upload another product's photos.
    await panel.getByTestId("import-images-clear").click();
    await expect(panel.getByText("No images uploaded yet")).toBeVisible();
    await input.setInputFiles([pngFile("runner-1.png"), pngFile("runner-2.png"), pngFile("runner-3.png")]);
    await expect(panel.getByTestId("import-image-ref")).toHaveCount(3);
    const row2 = await panel.getByTestId("import-images-row-value").inputValue();
    expect(row2.split(";")).toHaveLength(3);
    expect(row2.split(";").some((id) => row1.includes(id))).toBe(false);

    const csv = [
      "name,description,images,price_type,price_min,price_max,moq,unit,lead_time_days,currency,colour_notes",
      `Jute Floor Mat (fictional),Coir-backed jute floor mat,${row1},range,2.10,2.80,500,pc,25,USD,natural`,
      `Jute Table Runner (fictional),Hand-woven table runner,${row2},range,1.00,1.40,300,pc,20,USD,beige`,
      "Jute Wine Bag (fictional),Single bottle bag,,range,abc,1.20,1000,pc,20,USD,",
    ].join("\r\n");
    await page.getByTestId("import-upload").locator('input[type="file"]').setInputFiles(csvFile(csv));
    const results = page.getByTestId("import-results");
    await expect(results).toHaveAttribute("data-status", "ready");
    await expect(results.getByTestId("import-valid")).toContainText("2");
    await expect(results.getByTestId("import-invalid")).toContainText("1");
    const warning = results.getByTestId("import-warning");
    await expect(warning).toHaveCount(1);
    await expect(warning).toContainText("colour_notes");
    await expect(warning).toContainText("Unknown column; it was ignored.");
    const errorRows = results.getByTestId("import-error-row");
    await expect(errorRows.first()).toBeVisible();
    for (const r of await errorRows.all()) {
      await expect(r.getByTestId("import-error-product")).toHaveText("Jute Wine Bag (fictional)");
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await results.getByTestId("import-commit").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Import Products" }).click();
    await expect(results).toHaveAttribute("data-status", "committed");
    await expect(results.getByTestId("import-created").getByRole("link")).toHaveCount(2);
    await expect(page.getByTestId("import-images")).toHaveCount(0);
    const list = await (await page.request.get(`/api/v1/supplier/products?status=pending_review&categoryId=${sub.id}`)).json();
    expect(list.items.map((i: { name: string }) => i.name).sort()).toEqual([
      "Jute Floor Mat (fictional)",
      "Jute Table Runner (fictional)",
    ]);
  });

  test("@WF-042 an unverified supplier imports products straight into review (BR-PRD-17)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const s = await createSupplier({ tag: "pimport-unverified" });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier/products/import");
    // FF_UNVERIFIED_SUPPLIER_LISTING (B-09 approved, BR-PRD-17): unverified suppliers may submit products, so the
    // import (whose valid rows go straight to Pending Review, BR-PRD-18) is open to them too.
    const ids: string[] = [];
    for (let n = 1; n <= 3; n++) ids.push(await apiUpload(page, "product_image", pngFile(`unv-${n}.png`)));
    const csv = [
      "name,description,images,price_type,price_min,price_max,moq,unit,lead_time_days,currency",
      `Unverified Jute Bag (fictional),Plain jute bag,"${ids.join(";")}",range,1.10,1.40,500,pc,20,USD`,
    ].join("\r\n");
    const uploadId = await apiUpload(page, "product_import_csv", csvFile(csv));
    const res = await page.request.post("/api/v1/supplier/product-imports", {
      headers: originHeader(page),
      data: { uploadId, categoryId: sub.id },
    });
    expect(res.status(), await res.text()).toBe(202);
    const imp = (await res.json()) as { id: string; status: string; rowsValid: number; rowsInvalid: number };
    expect(imp).toMatchObject({ status: "ready", rowsValid: 1, rowsInvalid: 0 });
    const commit = await page.request.post(`/api/v1/supplier/product-imports/${imp.id}/commit`, {
      headers: originHeader(page),
      data: {},
    });
    expect(commit.status(), await commit.text()).toBe(200);
    const list = await (await page.request.get(`/api/v1/supplier/products?status=pending_review&categoryId=${sub.id}`)).json();
    expect(list.items.map((i: { name: string }) => i.name)).toEqual(["Unverified Jute Bag (fictional)"]);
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
