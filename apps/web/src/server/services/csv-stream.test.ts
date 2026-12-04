import { describe, expect, it, vi } from "vitest";
import { collectPages, pagedCsvStream } from "./csv-stream";

const data = Array.from({ length: 7 }, (_, i) => ({ id: i + 1 }));
const pager = () =>
  vi.fn(async (after: { id: number } | null, take: number) => data.filter((r) => r.id > (after?.id ?? 0)).slice(0, take));

describe("pagedCsvStream (T6-07)", () => {
  it("writes the header and every row in keyset pages, CRLF-terminated, identical to the buffered form", async () => {
    const page = pager();
    const stream = await pagedCsvStream({ header: ["id", "x"], total: 7, page, lines: (rows) => rows.map((r) => `${r.id},v`), batchRows: 3 });
    expect(page).toHaveBeenCalledTimes(1); // first page read before the response starts
    const text = await new Response(stream).text();
    expect(text).toBe(`id,x\r\n${data.map((r) => `${r.id},v\r\n`).join("")}`);
    expect(page.mock.calls.map((c) => [c[0]?.id ?? null, c[1]])).toEqual([[null, 3], [3, 3], [6, 1]]);
  });

  it("stops at total even when more rows appear meanwhile, and writes only the header for an empty export", async () => {
    const stream = await pagedCsvStream({ header: ["id"], total: 4, page: pager(), lines: (rows) => rows.map((r) => `${r.id}`), batchRows: 3 });
    expect(await new Response(stream).text()).toBe("id\r\n1\r\n2\r\n3\r\n4\r\n");
    const page = pager();
    const empty = await pagedCsvStream({ header: ["id"], total: 0, page, lines: () => [] });
    expect(await new Response(empty).text()).toBe("id\r\n");
    expect(page).not.toHaveBeenCalled();
  });

  it("collectPages reads every page up to total", async () => {
    expect((await collectPages(5, pager(), 2)).map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
    expect((await collectPages(50, pager(), 4)).map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
