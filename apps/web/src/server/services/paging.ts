// Offset cursors for admin and supplier lists whose sort keys are not unique (name, age). The cursor is opaque to
// clients (NextCursor); a malformed one is 422 like every other cursor.
import { validationFailed } from "../http/errors";

const MAX_OFFSET = 100_000;

export function offsetCursor(offset: number): string {
  return Buffer.from(`o:${offset}`).toString("base64url");
}

export function readOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const m = /^o:(\d{1,6})$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > MAX_OFFSET) {
    throw validationFailed([{ path: "cursor", code: "invalid_cursor", message: "Invalid cursor." }]);
  }
  return n;
}
