import { describe, expect, it } from "vitest";
import { canonicalJson, hashBody, requestHashOf } from "./idempotency";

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

  it("binds the hash to the request target when one is given (security review M3 L-1)", () => {
    expect(requestHashOf({}, "POST /a/QT-1")).not.toBe(requestHashOf({}, "POST /a/QT-2"));
    expect(requestHashOf(undefined, "POST /a/QT-1")).toBe(requestHashOf(null, "POST /a/QT-1"));
    expect(requestHashOf({ a: 1 }, "t")).not.toBe(requestHashOf({ a: 2 }, "t"));
    expect(requestHashOf({ a: 1 })).toBe(hashBody({ a: 1 }));
  });
});
