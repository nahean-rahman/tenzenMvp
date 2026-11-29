// Injectable clock for every time-based rule (staff idle timeout, rate windows, idempotency TTL, and later the
// 5-day auto-cancel / 7-day auto-confirm / 3-day clearance jobs). Production code calls now(); tests move time
// with setClock()/advanceClock() and always restore with resetClock().

type ClockFn = () => Date;

const g = globalThis as unknown as { __tenzenClock?: ClockFn };

export function now(): Date {
  return g.__tenzenClock ? g.__tenzenClock() : new Date();
}

export function nowMs(): number {
  return now().getTime();
}

/** Tests only: fix the clock at a point in time (or a function). */
export function setClock(at: Date | ClockFn): void {
  if (process.env.APP_ENV === "production" || process.env.APP_ENV === "staging") {
    throw new Error("setClock is not available on staging or production");
  }
  g.__tenzenClock = typeof at === "function" ? at : () => new Date(at.getTime());
}

/** Tests only: shift the current clock by `ms` milliseconds (keeps it running relative to real time). */
export function advanceClock(ms: number): void {
  const base = g.__tenzenClock;
  setClock(() => new Date((base ? base() : new Date()).getTime() + ms));
}

export function resetClock(): void {
  delete g.__tenzenClock;
}
