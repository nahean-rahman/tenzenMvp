import { describe, expect, it } from "vitest";
import { canonicalJson, hashBody } from "./idempotency";

describe("idempotency body hash (review M0 N3)", () => {
  it("does not depend on object key order, at any depth", () => {
    const a = { purpose: "rfq_attachment", fileName: "a.pdf", meta: { x: 1, y: [{ b: 2, a: 1 }] } };
    const b = { meta: { y: [{ a: 1, b: 2 }], x: 1 }, fileName: "a.pdf", purpose: "rfq_attachment" };
    expect(hashBody(a)).toBe(hashBody(b));
    expect(canonicalJson(b)).toBe('{"fileName":"a.pdf","meta":{"x":1,"y":[{"a":1,"b":2}]},"purpose":"rfq_attachment"}');
  });

  it("still distinguishes different requests (values, array order, null vs missing)", () => {
    expect(hashBody({ a: 1 })).not.toBe(hashBody({ a: 2 }));
    expect(hashBody({ a: [1, 2] })).not.toBe(hashBody({ a: [2, 1] }));
    expect(hashBody({ a: null })).not.toBe(hashBody({}));
    expect(hashBody(undefined)).toBe(hashBody(null));
  });

  it("drops undefined members like JSON.stringify does", () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
  });
});
