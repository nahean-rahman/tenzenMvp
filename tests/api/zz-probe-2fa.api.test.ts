// TEMPORARY investigation probe (not committed): repeats "counts parallel attempts atomically" and tallies outcomes.
import { afterAll, expect, it } from "vitest";
import { authCall, createUser, db, json, signIn, totpFromUri, uniqueEmail } from "./_helpers";
afterAll(async () => db.$disconnect());
it("probe", async () => {
  const tally: Record<string, number> = {};
  let survivors = 0;
  const N = Number(process.env.PROBE_N ?? 30);
  for (let k = 0; k < N; k++) {
    const u = await createUser({ email: uniqueEmail("probe"), staffRoles: ["super_admin"] });
    const { jar } = await signIn(u.email);
    const { totpURI } = await json(await authCall("/two-factor/enable", { jar, body: { password: u.password } }));
    const wrong = totpFromUri(totpURI) === "000000" ? "111111" : "000000";
    const all = await Promise.all(Array.from({ length: 12 }, () => authCall("/two-factor/verify-totp", { jar, body: { code: wrong } })));
    for (const r of all) {
      const b = await r.clone().json().catch(() => ({}));
      const key = `${r.status}:${(b as { code?: string }).code ?? ""}`;
      tally[key] = (tally[key] ?? 0) + 1;
    }
    survivors += await db.session.count({ where: { userId: u.id } });
  }
  console.log("PROBE_TALLY", JSON.stringify(tally), "survivors", survivors);
  expect(true).toBe(true);
}, 600_000);
