import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@tenzen/db";
import { expectDbError, runSeed } from "./_helpers";

const db = getDb();

beforeAll(() => {
  runSeed();
}, 180_000);
afterAll(async () => {
  // Remove the rows this file created so exact seed counts in other files stay valid.
  const probe = await db.user.findUnique({ where: { email: "probe@example.test" } });
  if (probe) {
    await db.membership.deleteMany({ where: { userId: probe.id } });
    await db.user.delete({ where: { id: probe.id } });
  }
  await db.settlement.deleteMany({ where: { netUsdMinor: 6_000_000n } });
  await db.$disconnect();
});

describe("database constraints (rules live in the database, not only in the app)", () => {
  it("rejects an order whose total is not subtotal + shipping, and lower-case currencies", async () => {
    await expectDbError(
      db.$executeRaw`UPDATE orders SET total_minor = total_minor + 1 WHERE public_id = 'ORD-24018'`,
      /orders_money_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE orders SET currency = 'usd' WHERE public_id = 'ORD-24018'`,
      /orders_currency_fmt/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE order_items SET line_total_minor = 1 WHERE order_id = (SELECT id FROM orders WHERE public_id = 'ORD-24018')`,
      /order_items_money_ck/,
    );
  });

  it("keeps on_hold and on_hold_from_status in step", async () => {
    await expectDbError(
      db.$executeRaw`UPDATE orders SET status = 'on_hold' WHERE public_id = 'ORD-24011'`,
      /orders_on_hold_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE orders SET on_hold_from_status = 'processing' WHERE public_id = 'ORD-24011'`,
      /orders_on_hold_ck/,
    );
  });

  it("allows only one live order per quotation", async () => {
    const [o] = await db.$queryRaw<
      { id: string }[]
    >`SELECT id FROM orders WHERE public_id = 'ORD-24018'`;
    const o2 = await db.order.findUniqueOrThrow({ where: { id: o!.id } });
    await expectDbError(
      db.order.create({
        data: {
          buyerCompanyId: o2.buyerCompanyId,
          supplierId: o2.supplierId,
          quotationId: o2.quotationId,
          createdById: o2.createdById,
          subtotalMinor: 100n,
          totalMinor: 100n,
        },
      }),
      /orders_one_live_per_quotation/,
    );
  });

  it("enforces the two-person rule for settlements over USD 50,000", async () => {
    const sup = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: "SUP-1012" } });
    const [a, b] = await db.user.findMany({
      where: { email: { in: ["nusrat.jahan@example.test", "super.admin@example.test"] } },
      orderBy: { email: "asc" },
    });
    const base = {
      supplierId: sup.id,
      periodStart: new Date("2026-11-01"),
      periodEnd: new Date("2026-11-30"),
      grossMinor: 6_000_000n,
      feesMinor: 0n,
      netMinor: 6_000_000n,
      netUsdMinor: 6_000_000n,
    };
    // over the threshold without the flag
    await expectDbError(
      db.settlement.create({ data: { ...base, requiresSecondApproval: false } }),
      /settlements_second_approval_ck/,
    );
    // flag set but processing with a single approver
    await expectDbError(
      db.settlement.create({
        data: {
          ...base,
          requiresSecondApproval: true,
          status: "processing",
          firstApprovedById: a!.id,
        },
      }),
      /settlements_second_approval_ck/,
    );
    // same person approving twice
    await expectDbError(
      db.settlement.create({
        data: {
          ...base,
          requiresSecondApproval: true,
          firstApprovedById: a!.id,
          secondApprovedById: a!.id,
        },
      }),
      /settlements_second_approval_ck/,
    );
    // two distinct approvers are accepted; net must equal gross - fees
    await expectDbError(
      db.settlement.create({ data: { ...base, netMinor: 1n, requiresSecondApproval: true } }),
      /settlements_money_ck/,
    );
    // M5 settlements_state_ck: leaving Scheduled needs the approval times as well as the approvers.
    const ok = await db.settlement.create({
      data: {
        ...base,
        requiresSecondApproval: true,
        status: "processing",
        firstApprovedById: a!.id,
        firstApprovedAt: new Date("2026-11-30T09:00:00Z"),
        secondApprovedById: b!.id,
        secondApprovedAt: new Date("2026-11-30T10:00:00Z"),
      },
    });
    expect(ok.publicId).toMatch(/^STL-\d{4,}$/);
  });

  it("keeps memberships consistent with their company kind and role set", async () => {
    const [u] = await db.user.findMany({ where: { email: "lena.fischer@example.test" } });
    const buyer = await db.buyerCompany.findUniqueOrThrow({ where: { publicId: "BUY-2002" } });
    const sup = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: "SUP-1002" } });
    const other = await db.user.create({
      data: { name: "Constraint Probe", email: "probe@example.test" },
    });
    // buyer companies have no "sales" role
    await expectDbError(
      db.membership.create({
        data: { userId: other.id, companyKind: "buyer", buyerCompanyId: buyer.id, role: "sales" },
      }),
      /memberships_kind_ck/,
    );
    // kind and company column must agree
    await expectDbError(
      db.membership.create({
        data: {
          userId: other.id,
          companyKind: "supplier",
          buyerCompanyId: buyer.id,
          role: "owner",
        },
      }),
      /memberships_kind_ck/,
    );
    // at most one membership per kind per user (B-29)
    await expectDbError(
      db.membership.create({
        data: { userId: u!.id, companyKind: "buyer", buyerCompanyId: buyer.id, role: "viewer" },
      }),
      /Unique constraint|unique/i,
    );
    const ok = await db.membership.create({
      data: { userId: other.id, companyKind: "supplier", supplierCompanyId: sup.id, role: "sales" },
    });
    expect(ok.role).toBe("sales");
  });

  it("enforces the M3 quoting constraints (withdraw reason, trade case/note targets, manual flags, one dismissal)", async () => {
    // BR-QT-04: a withdrawn quotation carries a reason.
    await expectDbError(
      db.$executeRaw`UPDATE quotations SET status = 'withdrawn', withdrawn_at = now() WHERE public_id = 'QT-1040'`,
      /quotations_withdraw_reason_ck/,
    );
    const [ids] = await db.$queryRaw<{ rfq: string; inq: string; sup: string; rule: string }[]>`
      SELECT (SELECT id FROM rfqs WHERE public_id = 'RFQ-8821') AS rfq,
             (SELECT id FROM inquiries ORDER BY public_id LIMIT 1) AS inq,
             (SELECT id FROM supplier_companies WHERE public_id = 'SUP-1001') AS sup,
             (SELECT id FROM flag_rules ORDER BY created_at LIMIT 1) AS rule`;
    // Exactly one target per trade case and trade note.
    await expectDbError(
      db.$executeRaw`INSERT INTO trade_cases (id, rfq_id, inquiry_id, updated_at) VALUES (gen_random_uuid(), ${ids!.rfq}::uuid, ${ids!.inq}::uuid, now())`,
      /trade_cases_target_ck/,
    );
    await expectDbError(
      db.$executeRaw`INSERT INTO trade_notes (id, body, updated_at) VALUES (gen_random_uuid(), 'note', now())`,
      /trade_notes_target_ck/,
    );
    // A manual trade flag has no rule; a rule hit has no reason code.
    await expectDbError(
      db.$executeRaw`INSERT INTO flag_hits (id, rule_id, target_type, target_id, reason, reason_code, updated_at)
        VALUES (gen_random_uuid(), ${ids!.rule}::uuid, 'rfq', ${ids!.rfq}::uuid, 'x', 'spam', now())`,
      /flag_hits_manual_ck/,
    );
    // ADR-008 §7: a revision snapshot is `<head>-v<n>` and uses no QT counter value; a head keeps `QT-<n>`.
    const snap = (pid: string, version: number) => db.$executeRaw`
      INSERT INTO quotations (id, public_id, supplier_id, buyer_company_id, rfq_id, parent_quotation_id, version, quantity, unit,
        unit_price_minor, freight_minor, total_minor, currency, status, updated_at)
      SELECT gen_random_uuid(), ${pid}, supplier_id, buyer_company_id, rfq_id, id, ${version}, quantity, unit,
        unit_price_minor, freight_minor, total_minor, currency, status, now()
      FROM quotations WHERE public_id = 'QT-1040'`;
    const [before] = await db.$queryRaw<{ v: bigint }[]>`SELECT value AS v FROM id_counter WHERE prefix = 'QT'`;
    try {
      await expectDbError(snap("QT-1040-v2", 1), /quotations_public_id_fmt/);
      await expectDbError(snap("QT-99999", 1), /quotations_public_id_fmt/);
      expect(await snap("QT-1040-v1", 1)).toBe(1);
      await expectDbError(snap("QT-1040-v1b", 1), /quotations_public_id_fmt/);
      const [after] = await db.$queryRaw<{ v: bigint }[]>`SELECT value AS v FROM id_counter WHERE prefix = 'QT'`;
      expect(after!.v).toBe(before!.v);
    } finally {
      await db.$executeRaw`DELETE FROM quotations WHERE public_id LIKE 'QT-1040-v%'`;
    }
    // B-72 flag-off: one "Not interested" row per (RFQ, user); two members of one company may each dismiss.
    const members = await db.$queryRaw<{ user_id: string }[]>`
      SELECT user_id FROM memberships WHERE supplier_company_id = ${ids!.sup}::uuid ORDER BY user_id LIMIT 2`;
    const dismiss = (u: string) =>
      db.$executeRaw`INSERT INTO rfq_dismissals (id, rfq_id, supplier_id, user_id) VALUES (gen_random_uuid(), ${ids!.rfq}::uuid, ${ids!.sup}::uuid, ${u}::uuid)`;
    try {
      await dismiss(members[0]!.user_id);
      await expectDbError(dismiss(members[0]!.user_id), /rfq_dismissals_rfq_id_user_id_key|Unique constraint/);
      if (members[1]) expect(await dismiss(members[1].user_id)).toBe(1);
      await expectDbError(
        db.$executeRaw`INSERT INTO rfq_dismissals (id, rfq_id, supplier_id) VALUES (gen_random_uuid(), ${ids!.rfq}::uuid, ${ids!.sup}::uuid)`,
        /user_id|null value/,
      );
    } finally {
      await db.$executeRaw`DELETE FROM rfq_dismissals WHERE rfq_id = ${ids!.rfq}::uuid AND supplier_id = ${ids!.sup}::uuid`;
    }
    // INQ-10: a buyer user's report is a manual hit (no rule, reason code, creator).
    const [buyer] = await db.$queryRaw<{ id: string }[]>`
      SELECT u.id FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.company_kind = 'buyer' ORDER BY u.email LIMIT 1`;
    try {
      expect(
        await db.$executeRaw`INSERT INTO flag_hits (id, target_type, target_id, reason, reason_code, created_by_id, updated_at)
          VALUES (gen_random_uuid(), 'inquiry', ${ids!.inq}::uuid, 'buyer report', 'off_platform_payment', ${buyer!.id}::uuid, now())`,
      ).toBe(1);
      await expectDbError(
        db.$executeRaw`INSERT INTO flag_hits (id, target_type, target_id, reason, created_by_id, updated_at)
          VALUES (gen_random_uuid(), 'inquiry', ${ids!.inq}::uuid, 'no reason code', ${buyer!.id}::uuid, now())`,
        /flag_hits_manual_ck/,
      );
    } finally {
      await db.$executeRaw`DELETE FROM flag_hits WHERE created_by_id = ${buyer!.id}::uuid`;
    }
    // RFQ-01: a Draft needs only a title; leaving Draft requires the core fields.
    await expectDbError(
      db.$executeRaw`UPDATE rfqs SET description = NULL WHERE public_id = 'RFQ-8821'`,
      /rfqs_draft_fields_ck/,
    );
    const [draft] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO rfqs (id, public_id, buyer_company_id, created_by_id, title, updated_at)
      SELECT gen_random_uuid(), 'RFQ-9999901', buyer_company_id, created_by_id, 'Title only draft', now() FROM rfqs WHERE public_id = 'RFQ-8821'
      RETURNING id`;
    try {
      await expectDbError(
        db.$executeRaw`UPDATE rfqs SET status = 'published' WHERE id = ${draft!.id}::uuid`,
        /rfqs_draft_fields_ck/,
      );
    } finally {
      await db.$executeRaw`DELETE FROM rfqs WHERE id = ${draft!.id}::uuid`;
    }
    // SQT-02/04: a quotation draft may leave quantity, unit, unit price and total empty; every non-draft row needs
    // all four (quotations_draft_fields_ck), and quotations_money_ck still checks the total once values exist.
    await expectDbError(
      db.$executeRaw`UPDATE quotations SET total_minor = NULL WHERE public_id = 'QT-1040'`,
      /quotations_draft_fields_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE quotations SET quantity = NULL, unit = NULL, unit_price_minor = NULL, total_minor = NULL WHERE public_id = 'QT-1041'`,
      /quotations_draft_fields_ck/,
    );
    const [qd] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO quotations (id, public_id, supplier_id, buyer_company_id, rfq_id, status, updated_at)
      SELECT gen_random_uuid(), 'QT-9999901', supplier_id, buyer_company_id, rfq_id, 'draft', now() FROM quotations WHERE public_id = 'QT-1040'
      RETURNING id`;
    try {
      // Empty draft is valid; a total without quantity and unit price is not, nor a missing total once computable.
      await expectDbError(
        db.$executeRaw`UPDATE quotations SET total_minor = 100 WHERE id = ${qd!.id}::uuid`,
        /quotations_draft_fields_ck/,
      );
      await expectDbError(
        db.$executeRaw`UPDATE quotations SET quantity = 10, unit_price_minor = 5 WHERE id = ${qd!.id}::uuid`,
        /quotations_draft_fields_ck/,
      );
      await expectDbError(
        db.$executeRaw`UPDATE quotations SET quantity = 10, unit_price_minor = 5, total_minor = 49 WHERE id = ${qd!.id}::uuid`,
        /quotations_money_ck/,
      );
      expect(await db.$executeRaw`UPDATE quotations SET quantity = 10, unit_price_minor = 5, total_minor = 50 WHERE id = ${qd!.id}::uuid`).toBe(1);
      // Leaving draft without a unit is refused.
      await expectDbError(
        db.$executeRaw`UPDATE quotations SET status = 'submitted', submitted_at = now() WHERE id = ${qd!.id}::uuid`,
        /quotations_draft_fields_ck/,
      );
      expect(await db.$executeRaw`UPDATE quotations SET unit = 'pc', status = 'submitted', submitted_at = now() WHERE id = ${qd!.id}::uuid`).toBe(1);
    } finally {
      await db.$executeRaw`DELETE FROM quotations WHERE id = ${qd!.id}::uuid`;
    }
  });

  it("enforces the M5 money rules (holds, one settlement per payment, settlement states)", async () => {
    // payments_hold_ck: On Hold only with its stored prior status, source and time; a Finance hold has a reason.
    await expectDbError(
      db.$executeRaw`UPDATE payments SET status = 'on_hold' WHERE order_id = (SELECT id FROM orders WHERE public_id = 'ORD-23987')`,
      /payments_hold_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE payments SET status = 'on_hold', on_hold_from_status = 'received', hold_source = 'finance', held_at = now()
        WHERE order_id = (SELECT id FROM orders WHERE public_id = 'ORD-23987')`,
      /payments_hold_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE payments SET on_hold_from_status = 'cleared' WHERE order_id = (SELECT id FROM orders WHERE public_id = 'ORD-23871')`,
      /payments_hold_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE payments SET status = 'received' WHERE order_id = (SELECT id FROM orders WHERE public_id = 'ORD-23871')`,
      /payments_hold_ck/,
    );
    // A payment is in at most one settlement (ADR-011 item 5).
    await expectDbError(
      db.$executeRaw`INSERT INTO settlement_items (id, settlement_id, order_id, payment_id, gross_minor, fee_minor, net_minor, updated_at)
        SELECT gen_random_uuid(), (SELECT id FROM settlements WHERE public_id = 'STL-0409'), p.order_id, p.id, p.amount_minor, 0, p.amount_minor, now()
        FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.public_id = 'ORD-23950'`,
      /settlement_items_one_per_payment_uq/,
    );
    // settlements_state_ck: Failed needs time + reason, Paid needs a reference, USD has rate 1, approval before
    // leaving Scheduled.
    await expectDbError(
      db.$executeRaw`UPDATE settlements SET status = 'failed' WHERE public_id = 'STL-0412'`,
      /settlements_state_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE settlements SET status = 'paid', paid_at = now() WHERE public_id = 'STL-0412'`,
      /settlements_state_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE settlements SET fx_rate_to_usd = 0.0085 WHERE public_id = 'STL-0412'`,
      /settlements_state_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE settlements SET first_approved_at = NULL, first_approved_by_id = NULL WHERE public_id = 'STL-0412'`,
      /settlements_state_ck/,
    );
  });

  it("enforces the M5 dispute and ticket rules (waiting party, decision, resolution, merge, timelines)", async () => {
    await expectDbError(
      db.$executeRaw`UPDATE disputes SET status = 'waiting_info' WHERE public_id = 'DSP-0107'`,
      /disputes_m5_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE disputes SET status = 'resolved', resolved_at = now() WHERE public_id = 'DSP-0107'`,
      /disputes_m5_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE disputes SET status = 'resolved', resolved_at = now(), decision = 'partial_refund' WHERE public_id = 'DSP-0107'`,
      /disputes_m5_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE disputes SET escalated_at = now() WHERE public_id = 'DSP-0107'`,
      /disputes_m5_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE tickets SET status = 'resolved', resolved_at = now() WHERE public_id = 'TKT-8821'`,
      /tickets_m5_ck/,
    );
    await expectDbError(
      db.$executeRaw`UPDATE tickets SET merged_into_id = id, status = 'closed', closed_at = now(), resolution_type = 'duplicate' WHERE public_id = 'TKT-8821'`,
      /tickets_m5_ck/,
    );
    // NULL-safe: a merge needs the duplicate resolution type, not just any closed ticket.
    await expectDbError(
      db.$executeRaw`UPDATE tickets SET merged_into_id = (SELECT id FROM tickets WHERE public_id = 'TKT-8745'), status = 'closed', closed_at = now()
        WHERE public_id = 'TKT-8821'`,
      /tickets_m5_ck/,
    );
    await expectDbError(
      db.$executeRaw`INSERT INTO escalation_rules (id, name, trigger, action, updated_at) VALUES (gen_random_uuid(), 'Breach notice', 'sla_breached', 'notify', now())`,
      /escalation_rules_ck/,
    );
    await expectDbError(
      db.$executeRaw`INSERT INTO dispute_events (id, dispute_id, kind, actor_kind, visibility, note)
        SELECT gen_random_uuid(), id, 'internal_note', 'staff', 'parties', 'Checked the packing list.' FROM disputes WHERE public_id = 'DSP-0107'`,
      /dispute_events_ck/,
    );
    await expectDbError(
      db.$executeRaw`INSERT INTO ticket_events (id, ticket_id, kind, actor_kind, from_status, to_status)
        SELECT gen_random_uuid(), id, 'status_changed', 'staff', 'assigned', 'assigned' FROM tickets WHERE public_id = 'TKT-8821'`,
      /ticket_events_ck/,
    );
    await expectDbError(
      db.$executeRaw`INSERT INTO ticket_escalations (id, ticket_id, target_team, reason, status, updated_at)
        SELECT gen_random_uuid(), id, 'finance', 'Refund question', 'closed', now() FROM tickets WHERE public_id = 'TKT-8821'`,
      /ticket_escalations_ck/,
    );
  });

  it("keeps custom roles to staff keys without impersonation, with unique names (BR-ADM-04)", async () => {
    const role = await db.customRole.create({ data: { name: "Constraint probe role" } });
    try {
      await expectDbError(
        db.customRolePermission.create({ data: { customRoleId: role.id, permissionKey: "admin.users.impersonate" } }),
        /custom_role_permissions_key_ck/,
      );
      await expectDbError(
        db.customRolePermission.create({ data: { customRoleId: role.id, permissionKey: "buyer.orders.view" } }),
        /custom_role_permissions_key_ck/,
      );
      // T5-28 (security S3): keys that grant or reset access.
      for (const permissionKey of ["admin.staff.manage", "admin.settings.roles", "admin.settings.security", "admin.users.reset_access"])
        await expectDbError(
          db.customRolePermission.create({ data: { customRoleId: role.id, permissionKey } }),
          /custom_role_permissions_refused_keys_ck/,
        );
      await expectDbError(
        db.customRole.create({ data: { name: "  constraint PROBE role " } }),
        /custom_roles_name_uq|Unique constraint/i,
      );
      const ok = await db.customRolePermission.create({
        data: { customRoleId: role.id, permissionKey: "admin.finance.view" },
      });
      expect(ok.permissionKey).toBe("admin.finance.view");
    } finally {
      await db.customRole.delete({ where: { id: role.id } });
    }
  });

  it("enforces unique, lower-case e-mails and referential integrity", async () => {
    await expectDbError(
      db.user.create({ data: { name: "Dup", email: "emma.schneider@example.test" } }),
      /Unique constraint|unique/i,
    );
    await expectDbError(
      db.user.create({ data: { name: "Upper", email: "Upper.Case@example.test" } }),
      /users_email_lower_ck/,
    );
    await expectDbError(
      db.$executeRaw`DELETE FROM supplier_companies WHERE public_id = 'SUP-1001'`,
      /foreign key|violates/i,
    );
  });
});
