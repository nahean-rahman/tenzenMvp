import { describe, expect, it, vi } from "vitest";
import { retryOnce } from "./retry";

describe("retryOnce", () => {
  it("runs once when the first run succeeds", async () => {
    const fn = vi.fn().mockResolvedValue(1);
    const onFailure = vi.fn();
    expect(await retryOnce(fn, onFailure)).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("retries exactly once after a failure and reports it", async () => {
    const err = new Error("boom");
    const fn = vi.fn().mockRejectedValueOnce(err).mockResolvedValueOnce(1);
    const onFailure = vi.fn();
    expect(await retryOnce(fn, onFailure)).toBe(true);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(err, 1);
  });

  it("gives up after the second failure without throwing and reports both", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("down"));
    const onFailure = vi.fn();
    expect(await retryOnce(fn, onFailure)).toBe(false);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(onFailure.mock.calls.map((c) => c[1])).toEqual([1, 2]);
  });
});
