import { describe, expect, it } from "vitest";
import { containsText, escapeLike, likePattern, startsWithText } from "./like";

describe("literal LIKE helpers (T6-07)", () => {
  it("escapes %, _ and the escape character itself", () => {
    expect(escapeLike("50%_off\\now")).toBe("50\\%\\_off\\\\now");
    expect(escapeLike("plain text")).toBe("plain text");
    expect(escapeLike("")).toBe("");
    expect(escapeLike("%%__")).toBe("\\%\\%\\_\\_");
  });

  it("wraps the escaped term for substring ILIKE", () => {
    expect(likePattern("a_b")).toBe("%a\\_b%");
    expect(likePattern("%")).toBe("%\\%%");
  });

  it("builds Prisma filters with the escaped term", () => {
    expect(containsText("10%")).toEqual({ contains: "10\\%", mode: "insensitive" });
    expect(startsWithText("auth.two_")).toEqual({ startsWith: "auth.two\\_" });
  });
});
