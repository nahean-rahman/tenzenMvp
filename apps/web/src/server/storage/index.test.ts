import { describe, expect, it } from "vitest";
import {
  StorageUnavailableError,
  blobDriver,
  contentDisposition,
  driverByName,
  localDriver,
  localDriverAllowed,
  selectStorage,
} from "./index";

describe("storage driver selection (review M0 N4)", () => {
  it("uses Blob whenever a token is configured", () => {
    for (const APP_ENV of ["development", "test", "staging", "production"] as const) {
      expect(selectStorage({ APP_ENV, BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x" })).toBe(blobDriver);
    }
  });

  it("falls back to the local disk only in automated tests (ADR-013: development uses Vercel Blob)", () => {
    expect(selectStorage({ APP_ENV: "test", BLOB_READ_WRITE_TOKEN: undefined })).toBe(localDriver);
    expect(localDriverAllowed({ APP_ENV: "development" })).toBe(false);
    expect(() => selectStorage({ APP_ENV: "development", BLOB_READ_WRITE_TOKEN: undefined })).toThrow(StorageUnavailableError);
    expect(localDriverAllowed({ APP_ENV: "staging" })).toBe(false);
    expect(localDriverAllowed({ APP_ENV: "production" })).toBe(false);
  });

  it.each(["staging", "production"] as const)("refuses the local disk on %s with 503 storage_unavailable", (APP_ENV) => {
    let err: unknown;
    try {
      selectStorage({ APP_ENV, BLOB_READ_WRITE_TOKEN: undefined });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(StorageUnavailableError);
    expect(err).toMatchObject({ status: 503, code: "INTERNAL_ERROR", details: { reason: "storage_unavailable" } });
    expect(() => driverByName("local", { APP_ENV })).toThrow(StorageUnavailableError);
    expect(driverByName("blob", { APP_ENV })).toBe(blobDriver);
  });
});

describe("contentDisposition (review M0 S5)", () => {
  it("images inline, documents as attachments, under their own name", () => {
    expect(contentDisposition("image/png", "tote.png")).toBe(`inline; filename="tote.png"; filename*=UTF-8''tote.png`);
    expect(contentDisposition("application/pdf", "Price list 2026.pdf")).toBe(
      `attachment; filename="Price list 2026.pdf"; filename*=UTF-8''Price%20list%202026.pdf`,
    );
  });

  it("never lets a name break out of the header and keeps non-ASCII names in filename*", () => {
    expect(contentDisposition("application/pdf", 'a";b\\c.pdf')).toBe(
      `attachment; filename="a__b_c.pdf"; filename*=UTF-8''a%22%3Bb%5Cc.pdf`,
    );
    expect(contentDisposition("application/pdf", "চালান.pdf")).toMatch(/^attachment; filename="_____\.pdf"; filename\*=UTF-8''%E0%A6/);
    expect(contentDisposition("application/pdf", null)).toBe(`attachment; filename="file"; filename*=UTF-8''file`);
  });
});
