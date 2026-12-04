// Streamed CSV bodies for the staff exports (M6 T6-07; performance review M5 P2-5, KNOWN_ISSUES M5 "exports still
// buffered"). The caller checks limits and writes its audit row before the response starts, so every refusal is still
// a JSON error; the body is then read in keyset pages and never held in memory as a whole. The bytes are exactly what
// the buffered form produced: the header line and one line per row, each ending in CRLF.

/** Rows read per statement while streaming an export. */
export const EXPORT_BATCH_ROWS = 2_000;

export interface PagedCsv<T> {
  /** Header cells (already safe; written as given). */
  header: readonly string[];
  /** At most this many rows are written (the count the caller checked and audited). */
  total: number;
  /** Keyset page: rows strictly after `after` in the export order (`null` = from the start). */
  page: (after: T | null, take: number) => Promise<T[]>;
  /** One CSV line (without the line ending) per row; may resolve names per page. */
  lines: (rows: T[]) => Promise<string[]> | string[];
  /** Rows per page (default and maximum EXPORT_BATCH_ROWS). */
  batchRows?: number;
}

/**
 * Reads the first page now (so a database error before the response starts is still a JSON error) and returns a
 * stream that writes the header, then each page as it is read.
 */
export async function pagedCsvStream<T>(p: PagedCsv<T>): Promise<ReadableStream<Uint8Array>> {
  const batch = Math.max(1, Math.min(p.batchRows ?? EXPORT_BATCH_ROWS, EXPORT_BATCH_ROWS));
  const encoder = new TextEncoder();
  let pending: T[] | null = p.total > 0 ? await p.page(null, Math.min(batch, p.total)) : [];
  let last: T | null = null;
  let sent = 0;
  let headerSent = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!headerSent) {
        headerSent = true;
        controller.enqueue(encoder.encode(`${p.header.join(",")}\r\n`));
        return;
      }
      const left = p.total - sent;
      const rows = pending ?? (left > 0 && last !== null ? await p.page(last, Math.min(batch, left)) : []);
      pending = null;
      const take = rows.slice(0, Math.max(left, 0));
      if (!take.length) {
        controller.close();
        return;
      }
      const lines = await p.lines(take);
      controller.enqueue(encoder.encode(lines.map((l) => `${l}\r\n`).join("")));
      sent += take.length;
      last = take[take.length - 1]!;
    },
  });
}

/** Every row of a paged export in one array (small callers and tests; STL-10 XLSX streams since T6-22). */
export async function collectPages<T>(total: number, page: PagedCsv<T>["page"], batchRows = EXPORT_BATCH_ROWS): Promise<T[]> {
  const out: T[] = [];
  let last: T | null = null;
  while (out.length < total) {
    const rows = await page(last, Math.min(batchRows, total - out.length));
    if (!rows.length) break;
    out.push(...rows);
    last = rows[rows.length - 1]!;
  }
  return out;
}
