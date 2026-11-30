// T1-08: transition() checks the entity's status machine and writes the audit row in the same transaction.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { InvalidTransitionError } from "@tenzen/shared";
import { SYSTEM_ACTOR, TRANSITION_AUDIT_EVENTS, transition } from "../../apps/web/src/server/audit";
import { toApiError } from "../../apps/web/src/server/http/errors";
import { db } from "./_helpers";

afterAll(async () => db.$disconnect());

describe("audit transition helper", () => {
  it("writes the contract event name with before/after status for a legal move", async () => {
    const id = randomUUID();
    const action = await transition(db, {
      entity: "verification_case",
      entityId: id,
      entityPublicId: "VC-TEST",
      from: "not_started",
      to: "submitted",
      action: "submit",
      actor: SYSTEM_ACTOR,
      after: { levelRequested: "verified" },
      meta: { ip: "10.0.0.1", userAgent: "tests" },
    });
    expect(action).toBe("verification_case.submitted");
    const row = await db.auditLog.findFirstOrThrow({ where: { entityId: id } });
    expect(row).toMatchObject({
      action: "verification_case.submitted",
      entityType: "VerificationCase",
      entityPublicId: "VC-TEST",
      actorRole: "system",
      ip: "10.0.0.1",
      before: { status: "not_started" },
      after: { status: "submitted", levelRequested: "verified" },
    });
  });

  it("rejects an illegal move with 409 invalid_state_transition and writes nothing (rolled back)", async () => {
    const id = randomUUID();
    const err = await db
      .$transaction(async (tx) => {
        await transition(tx, { entity: "product", entityId: id, from: "draft", to: "pending_review", action: "submit", actor: SYSTEM_ACTOR });
        await transition(tx, { entity: "product", entityId: id, from: "archived", to: "approved" as never, action: "approve", actor: SYSTEM_ACTOR });
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidTransitionError);
    const api = toApiError(err);
    expect(api.status).toBe(409);
    expect(api.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "archived" });
    expect(await db.auditLog.count({ where: { entityId: id } })).toBe(0);
  });

  it("maps every machine action that has an audit event to a real transition", () => {
    for (const [name, def] of Object.entries(TRANSITION_AUDIT_EVENTS)) {
      const actions = new Set(def.machine.transitions.map((t) => t.action));
      for (const a of Object.keys(def.events)) expect(actions.has(a), `${name}.${a}`).toBe(true);
    }
  });
});
