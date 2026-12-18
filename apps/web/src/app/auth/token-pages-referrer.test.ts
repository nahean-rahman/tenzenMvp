// Security S-14 / S-06: pages whose URL carries a secret token (password reset landing `?token=`, reset form
// `/auth/reset/:token`, invitation `/auth/invite/:token`) set `Referrer-Policy: no-referrer` through their metadata,
// so the token never leaves in a Referer header.
import { describe, expect, it } from "vitest";
import { metadata as resetLanding } from "./reset/page";
import { metadata as resetForm } from "./reset/[token]/page";
import { metadata as invite } from "./invite/[token]/page";

describe("token pages send no referrer", () => {
  it.each([
    ["/auth/reset (?token=, ?error=)", resetLanding],
    ["/auth/reset/:token", resetForm],
    ["/auth/invite/:token", invite],
  ])("%s", (_page, metadata) => {
    expect(metadata.referrer).toBe("no-referrer");
  });
});
