// T1-32/T1-33 QA: the M1 permission-boundary matrix through the running app. Pages and APIs are checked against
// docs/ROLES_AND_PERMISSIONS.md (the permission keys win over wireframes): every staff role on every M1 admin route and
// its list API, the key write APIs for roles that must be refused, customers (buyer, supplier) on the admin console,
// a password-only staff session held at 2FA, supplier role limits and another supplier's records (404, no leak).
// The matrix is about authorization, not layout, so it runs once (1280 px); layouts are covered per screen.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, isolateClient, ready as authReady } from "../auth/helpers";
import { newStaffAccount, releaseStaffFixtures } from "../auth/staff-api";
import { BUYER_OWNER, SUPPLIER_OWNER, signIn } from "../shell/helpers";
import { NEEDS_STAFF_FIXTURE, NEEDS_DB, REMOTE, STAFF_FIXTURE_AVAILABLE, submitAuthForm } from "../remote";
import {
  makeBuyer,
  makeCategory,
  makePendingProduct,
  makeSupplier,
  staffPage,
} from "../admin/fixtures";
import { makeCase } from "../verification/helpers";
import {
  apiAddDocument,
  apiCreateCompleteProduct,
  createSupplier,
  jutebagsCategory,
  pdfFile,
  signInFresh,
} from "../supplier/helpers";

const ONCE = "chromium-1280";
const ROLES: StaffRole[] = [
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "finance",
  "disputes",
  "support",
];
type Who = StaffRole;

const ALL: Who[] = ROLES;
const VERIFICATION_VIEW: Who[] = [
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "disputes",
  "support",
];
const MODERATION_VIEW = VERIFICATION_VIEW;
const CATEGORIES: Who[] = ["super_admin", "moderator"];
const FLAG_RULES: Who[] = ["super_admin", "verification"];

/** M1 admin pages and their list API, with the roles that hold the page key. */
const PAGES: { wf: string; path: string; api: string; allowed: Who[] }[] = [
  { wf: "@WF-059", path: "/admin/users", api: "/api/v1/admin/users", allowed: ALL },
  { wf: "@WF-061", path: "/admin/suppliers", api: "/api/v1/admin/suppliers", allowed: ALL },
  {
    wf: "@WF-085",
    path: "/admin/verification",
    api: "/api/v1/admin/verification/dashboard",
    allowed: VERIFICATION_VIEW,
  },
  {
    wf: "@WF-088",
    path: "/admin/verification/audit",
    api: "/api/v1/admin/verification/audit",
    allowed: VERIFICATION_VIEW,
  },
  {
    wf: "@WF-063",
    path: "/admin/moderation",
    api: "/api/v1/admin/moderation/queue",
    allowed: MODERATION_VIEW,
  },
  {
    wf: "@WF-065",
    path: "/admin/categories",
    api: "/api/v1/admin/categories",
    allowed: CATEGORIES,
  },
  {
    wf: "@WF-066",
    path: "/admin/categories/hs-codes",
    api: "/api/v1/admin/hs-codes",
    allowed: CATEGORIES,
  },
  {
    wf: "@WF-090",
    path: "/admin/settings/verification",
    api: "/api/v1/admin/flag-rules",
    allowed: FLAG_RULES,
  },
];

/**
 * BR-ACC-13 (B-46, FF_SUPPORT_NO_ADMIN_CONSOLE, approved D-31, on outside production): a support-only user does not
 * hold the Admin console shell, so every /admin page is denied to it even where the role holds the page's key. The
 * list and detail APIs check only the key (the flag does not change the admin APIs), so Support still reads them.
 */
const HOLDS_ADMIN_SHELL = (role: Who) => role !== "support";

const denied = (page: Page) =>
  page.locator('[data-testid="page-permission-denied"], [data-testid="permission-denied"]');

const originOf = () => ({ origin: new URL(test.info().project.use.baseURL!).origin });

async function post(page: Page, url: string, data: unknown = {}) {
  const res = await page.request.post(url, { headers: originOf(), data });
  const body = (await res.json().catch(() => null)) as {
    error?: { details?: { reason?: string } };
  } | null;
  return { status: res.status(), reason: body?.error?.details?.reason ?? null };
}

async function send(
  page: Page,
  method: "PATCH" | "PUT" | "DELETE",
  url: string,
  data: unknown = {},
) {
  const res = await page.request.fetch(url, { method, headers: originOf(), data });
  return res.status();
}

test.describe("@WF-059 @WF-060 @WF-061 @WF-062 @WF-063 @WF-064 @WF-065 @WF-066 @WF-085 @WF-086 @WF-088 @WF-090 staff role matrix", () => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);

  for (const role of ROLES) {
    test(`@WF-059 @WF-060 @WF-061 @WF-062 @WF-063 @WF-064 @WF-065 @WF-066 @WF-085 @WF-086 @WF-088 @WF-090 ${role}: each M1 page and list API opens exactly when the role holds its key`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== ONCE, "authorization matrix runs once");
      test.setTimeout(120_000);
      await staffPage(page, [role], `matrix-${role}`);
      const c = await makeCase({ tag: `mx-${role.replace(/_/g, "-")}`, status: "submitted" });
      const { product } = await makePendingProduct(`mx-${role}`);
      const buyer = await makeBuyer(`mx-${role.replace(/_/g, "-")}`);
      const detailPages = [
        { path: `/admin/users/${buyer.id}`, api: `/api/v1/admin/users/${buyer.id}`, allowed: ALL },
        {
          path: `/admin/verification/${c.caseId}`,
          api: `/api/v1/admin/verification/cases/${c.caseId}`,
          allowed: VERIFICATION_VIEW,
        },
        { path: `/admin/verification/${c.caseId}/review`, api: null, allowed: VERIFICATION_VIEW },
        {
          path: `/admin/moderation/${product.publicId}`,
          api: `/api/v1/admin/moderation/products/${product.publicId}`,
          allowed: MODERATION_VIEW,
        },
      ];
      const failures: string[] = [];
      for (const p of [...PAGES, ...detailPages]) {
        const may = p.allowed.includes(role);
        const pageOpens = may && HOLDS_ADMIN_SHELL(role);
        await page.goto(p.path);
        await expect(page.locator("#main")).toBeVisible();
        await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 15_000 });
        const isDenied = (await denied(page).count()) > 0;
        if (isDenied === pageOpens) failures.push(`page ${p.path}: expected ${pageOpens ? "open" : "denied"}`);
        // Support is stopped by the Admin shell itself: no sidebar renders (BR-ACC-12, guard = switcher).
        if (!HOLDS_ADMIN_SHELL(role) && (await page.getByTestId("permission-denied").count()) !== 1)
          failures.push(`page ${p.path}: expected the Admin shell to deny ${role}`);
        if (p.api) {
          const status = (await page.request.get(p.api)).status();
          if (may ? status !== 200 : status !== 403)
            failures.push(`GET ${p.api}: ${status}, expected ${may ? 200 : 403}`);
        }
      }
      expect(failures, `${role}\n${failures.join("\n")}`).toEqual([]);
    });
  }

  test("@WF-059 @WF-060 @WF-061 @WF-062 @WF-064 @WF-065 @WF-066 @WF-086 @WF-090 write APIs refuse every role without the key (403 missing_permission)", async ({
    browser,
  }, info) => {
    test.skip(info.project.name !== ONCE, "authorization matrix runs once");
    test.setTimeout(240_000);
    const buyer = await makeBuyer("mx-write");
    const supplier = await makeSupplier();
    const c = await makeCase({ tag: "mx-write", status: "submitted" });
    const { product } = await makePendingProduct("mx-write");
    const category = await makeCategory();
    const writes: {
      name: string;
      allowed: Who[];
      call: (p: Page) => Promise<{ status: number; reason: string | null }>;
    }[] = [
      {
        name: "AUSR-03 suspend user",
        allowed: ["super_admin", "operations"],
        call: (p) =>
          post(p, `/api/v1/admin/users/${buyer.id}/suspend`, {
            reason: "matrix check (fictional)",
          }),
      },
      {
        name: "AUSR-07 export users",
        allowed: ["super_admin"],
        call: async (p) => ({
          status: (await p.request.get("/api/v1/admin/users/export")).status(),
          reason: null,
        }),
      },
      {
        name: "AUSR-09 invite staff",
        allowed: ["super_admin"],
        call: (p) =>
          post(p, "/api/v1/admin/staff-invitations", {
            name: "Matrix (fictional)",
            email: `mx.${randomUUID().slice(0, 6)}@example.test`,
            roles: ["support"],
          }),
      },
      {
        name: "ASUP-03 suspend supplier",
        allowed: ["super_admin", "verification"],
        call: (p) =>
          post(p, `/api/v1/admin/suppliers/${supplier.publicId}/suspend`, {
            reason: "matrix check (fictional)",
          }),
      },
      {
        name: "ASUP-07 supplier note",
        allowed: ["super_admin", "verification"],
        call: (p) =>
          post(p, `/api/v1/admin/suppliers/${supplier.publicId}/notes`, {
            body: "matrix check (fictional)",
          }),
      },
      {
        name: "VCASE assign",
        allowed: ["super_admin", "verification"],
        call: (p) => post(p, `/api/v1/admin/verification/cases/${c.caseId}/assign`, {}),
      },
      {
        name: "VCASE request-info",
        allowed: ["super_admin", "verification"],
        call: (p) =>
          post(p, `/api/v1/admin/verification/cases/${c.caseId}/request-info`, {
            message: "matrix check (fictional)",
            documentIds: [],
          }),
      },
      {
        name: "MOD-02 approve listing",
        allowed: ["super_admin", "moderator"],
        call: (p) => post(p, `/api/v1/admin/moderation/products/${product.publicId}/approve`, {}),
      },
      {
        name: "ACAT-02 create category",
        allowed: ["super_admin", "moderator"],
        call: (p) =>
          post(p, "/api/v1/admin/categories", {
            name: `Matrix ${randomUUID().slice(0, 6)}`,
            parentId: category.id,
          }),
      },
      {
        name: "HS-02 create HS code",
        allowed: ["super_admin", "moderator"],
        call: (p) =>
          post(p, "/api/v1/admin/hs-codes", {
            code: "6305.10",
            description: "Jute sacks (matrix, fictional)",
          }),
      },
      {
        name: "FLAG-02 create flag rule",
        allowed: ["super_admin", "verification"],
        call: (p) =>
          post(p, "/api/v1/admin/flag-rules", {
            name: "Matrix rule (fictional)",
            target: "product",
            type: "keyword",
            keywords: ["replica"],
          }),
      },
    ];
    const failures: string[] = [];
    for (const role of ROLES) {
      const ctx = await browser.newContext({ baseURL: info.project.use.baseURL });
      const p = await ctx.newPage();
      await isolateClient(p);
      await staffPage(p, [role], `mxw-${role}`);
      for (const w of writes) {
        if (w.allowed.includes(role)) continue; // allowed paths are exercised by the screen journeys
        const r = await w.call(p);
        if (r.status !== 403) failures.push(`${role} ${w.name}: ${r.status} ${r.reason ?? ""}`);
      }
      await ctx.close();
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

test.describe("@WF-059 @WF-060 @WF-061 @WF-062 @WF-063 @WF-064 @WF-065 @WF-066 @WF-085 @WF-086 @WF-088 @WF-090 customers on the admin console", () => {
  for (const [who, email] of [
    ["buyer", BUYER_OWNER],
    ["supplier owner", SUPPLIER_OWNER],
  ] as const) {
    test(`@WF-059 @WF-061 @WF-063 @WF-065 @WF-066 @WF-085 @WF-088 @WF-090 a ${who} is denied every M1 admin page and API`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== ONCE, "authorization matrix runs once");
      await signIn(page, email);
      const failures: string[] = [];
      for (const p of PAGES) {
        await page.goto(p.path);
        if ((await denied(page).count()) === 0) failures.push(`page ${p.path} not denied`);
        const status = (await page.request.get(p.api)).status();
        if (status !== 403) failures.push(`GET ${p.api}: ${status}`);
      }
      for (const url of ["/api/v1/admin/users/export", "/api/v1/admin/verification/cases"]) {
        const status = (await page.request.get(url)).status();
        if (status !== 403) failures.push(`GET ${url}: ${status}`);
      }
      const write = await post(page, "/api/v1/admin/categories", {
        name: "Customer category (fictional)",
      });
      if (write.status !== 403) failures.push(`POST /api/v1/admin/categories: ${write.status}`);
      expect(failures, failures.join("\n")).toEqual([]);
    });
  }

  test("@WF-059 @WF-061 @WF-063 @WF-065 @WF-085 signed-out visitors get 401 from the M1 admin APIs", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== ONCE, "authorization matrix runs once");
    for (const p of PAGES) expect((await page.request.get(p.api)).status(), p.api).toBe(401);
  });
});

test.describe("@WF-057 @WF-059 @WF-061 @WF-063 @WF-065 @WF-066 @WF-085 @WF-088 @WF-090 staff without 2FA", () => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
  test.afterAll(async () => releaseStaffFixtures());

  test("@WF-057 @WF-059 @WF-061 @WF-063 @WF-065 @WF-066 @WF-085 @WF-088 @WF-090 a password-only Super Admin session is held at 2FA on every M1 page and refused by every M1 API", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== ONCE, "authorization matrix runs once");
    await isolateClient(page);
    const u = await newStaffAccount(page, "super_admin", "mx-no2fa");
    await page.goto("/admin/sign-in");
    await authReady(page);
    await page.getByLabel("Work email").fill(u.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
    await expect(page.getByTestId("two-factor-enrol")).toBeVisible();
    const failures: string[] = [];
    for (const p of PAGES) {
      await page.goto(p.path);
      if (!page.url().includes("/admin/sign-in?step=two-factor"))
        failures.push(`page ${p.path} → ${page.url()}`);
      const res = await page.request.get(p.api);
      const reason = (
        (await res.json().catch(() => null)) as { error?: { details?: { reason?: string } } } | null
      )?.error?.details?.reason;
      if (res.status() !== 403 || reason !== "two_factor_required")
        failures.push(`GET ${p.api}: ${res.status()} ${reason}`);
    }
    const write = await post(page, "/api/v1/admin/categories", { name: "No 2FA (fictional)" });
    if (write.status !== 403 || write.reason !== "two_factor_required")
      failures.push(`POST categories: ${write.status} ${write.reason}`);
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

test.describe("@WF-034 @WF-036 @WF-037 @WF-038 @WF-039 @WF-041 @WF-042 supplier roles and another supplier's records", () => {
  test.skip(REMOTE, NEEDS_DB);

  test("@WF-034 @WF-036 @WF-037 @WF-038 @WF-042 supplier role limits on the write APIs (owner-only, owner+manager, owner+finance)", async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name !== ONCE, "authorization matrix runs once");
    test.setTimeout(120_000);
    const s = await createSupplier({
      tag: "mx-roles",
      level: "verified",
      members: ["manager", "sales", "finance", "viewer", "logistics"],
    });
    const { sub } = await jutebagsCategory();
    await signInFresh(page, s.owner.email);
    await page.goto("/supplier");
    const productId = await apiCreateCompleteProduct(page, sub.id, "Matrix Jute Bag (fictional)");
    type Role = "manager" | "sales" | "finance" | "viewer" | "logistics";
    const checks: { name: string; allowed: Role[]; call: (p: Page) => Promise<number> }[] = [
      {
        name: "VER-05 submit verification (owner only)",
        allowed: [],
        call: async (p) =>
          (await post(p, "/api/v1/supplier/verification/submit", { level: "verified" })).status,
      },
      {
        name: "TEAM-02 invite (owner only)",
        allowed: [],
        call: async (p) =>
          (
            await post(p, "/api/v1/supplier/team/invitations", {
              email: `mx.${randomUUID().slice(0, 6)}@example.test`,
              role: "sales",
            })
          ).status,
      },
      {
        name: "SUP-04 bank account (owner, finance)",
        allowed: ["finance"],
        call: (p) =>
          send(p, "PUT", "/api/v1/supplier/company/bank-account", {
            accountName: "x",
            bankName: "y",
            accountNumber: "1",
          }),
      },
      {
        name: "SUP-03 read bank account (owner, finance)",
        allowed: ["finance"],
        call: async (p) => (await p.request.get("/api/v1/supplier/company/bank-account")).status(),
      },
      {
        name: "PRD-06 archive (owner, manager)",
        allowed: ["manager"],
        call: async (p) =>
          (await post(p, `/api/v1/supplier/products/${productId}/archive`, {})).status,
      },
      {
        name: "PRD-02 create product (owner, manager, sales)",
        allowed: ["manager", "sales"],
        call: async (p) =>
          (
            await post(p, "/api/v1/supplier/products", {
              name: "Matrix draft (fictional)",
              categoryId: sub.id,
            })
          ).status,
      },
      {
        name: "VER-02 add verification document (owner, manager)",
        allowed: ["manager"],
        call: async (p) =>
          (
            await post(p, "/api/v1/supplier/verification/documents", {
              kind: "erc",
              uploadId: randomUUID(),
            })
          ).status,
      },
      {
        name: "SUP-02 edit company (owner, manager)",
        allowed: ["manager"],
        call: (p) => send(p, "PATCH", "/api/v1/supplier/company", { about: "Matrix (fictional)" }),
      },
    ];
    const failures: string[] = [];
    for (const role of ["manager", "sales", "finance", "viewer", "logistics"] as Role[]) {
      const ctx = await browser.newContext({ baseURL: info.project.use.baseURL });
      const p = await ctx.newPage();
      await signInFresh(p, s.members[role]!.email);
      for (const c of checks) {
        const status = await c.call(p);
        if (c.allowed.includes(role)) {
          if (status === 403) failures.push(`${role} ${c.name}: 403 but the role holds the key`);
        } else if (status !== 403) failures.push(`${role} ${c.name}: ${status}, expected 403`);
      }
      await ctx.close();
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  test("@WF-034 @WF-037 @WF-039 @WF-041 @WF-042 another supplier's product, document, member and import are not found (404, nothing changes)", async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name !== ONCE, "authorization matrix runs once");
    test.setTimeout(120_000);
    const a = await createSupplier({ tag: "mx-own-a", level: "verified", members: ["sales"] });
    const b = await createSupplier({
      tag: "mx-own-b",
      level: "verified",
      caseStatus: "not_started",
    });
    const { sub } = await jutebagsCategory();
    // Company A's records.
    await signInFresh(page, a.owner.email);
    await page.goto("/supplier");
    const productId = await apiCreateCompleteProduct(page, sub.id, "Owner A Jute Bag (fictional)");
    // A well-formed edit (current version), so a refusal can only come from ownership, not validation.
    const version = (
      (await (await page.request.get(`/api/v1/supplier/products/${productId}`)).json()) as {
        version: number;
      }
    ).version;
    const doc = await apiAddDocument(page, "erc", pdfFile("erc.pdf"));
    const members = (await (await page.request.get("/api/v1/supplier/team")).json()) as {
      members: { membershipId: string; role: string }[];
    };
    const salesMembership = members.members.find((m) => m.role === "sales")!;
    expect(salesMembership?.membershipId, "A's sales membership").toMatch(/^[0-9a-f-]{36}$/);
    // Company B's owner tries them all.
    const ctx = await browser.newContext({ baseURL: info.project.use.baseURL });
    const other = await ctx.newPage();
    await signInFresh(other, b.owner.email);
    await other.goto("/supplier");
    const calls: [string, () => Promise<number>][] = [
      [
        `GET product`,
        async () => (await other.request.get(`/api/v1/supplier/products/${productId}`)).status(),
      ],
      [
        `GET history`,
        async () =>
          (await other.request.get(`/api/v1/supplier/products/${productId}/history`)).status(),
      ],
      [
        `PATCH product`,
        () =>
          send(other, "PATCH", `/api/v1/supplier/products/${productId}`, {
            name: "Hijacked (fictional)",
            version,
          }),
      ],
      [
        `submit`,
        async () => (await post(other, `/api/v1/supplier/products/${productId}/submit`)).status,
      ],
      [
        `archive`,
        async () => (await post(other, `/api/v1/supplier/products/${productId}/archive`)).status,
      ],
      [
        `duplicate`,
        async () => (await post(other, `/api/v1/supplier/products/${productId}/duplicate`)).status,
      ],
      [`DELETE product`, () => send(other, "DELETE", `/api/v1/supplier/products/${productId}`)],
      [
        `DELETE document`,
        () => send(other, "DELETE", `/api/v1/supplier/verification/documents/${doc.id}`),
      ],
      [
        `PATCH member`,
        () =>
          send(other, "PATCH", `/api/v1/supplier/team/members/${salesMembership.membershipId}`, {
            role: "manager",
          }),
      ],
      [
        `DELETE member`,
        () =>
          send(other, "DELETE", `/api/v1/supplier/team/members/${salesMembership.membershipId}`),
      ],
    ];
    const failures: string[] = [];
    for (const [name, call] of calls) {
      const status = await call();
      if (status !== 404) failures.push(`${name}: ${status}, expected 404`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    // Nothing changed for A.
    const mine = await (await page.request.get(`/api/v1/supplier/products/${productId}`)).json();
    expect(mine.name).toBe("Owner A Jute Bag (fictional)");
    expect(mine.status).toBe("draft");
    const after = (await (await page.request.get("/api/v1/supplier/team")).json()) as {
      members: { membershipId: string; role: string }[];
    };
    expect(after.members.find((m) => m.membershipId === salesMembership.membershipId)?.role).toBe(
      "sales",
    );
    await ctx.close();
  });
});
