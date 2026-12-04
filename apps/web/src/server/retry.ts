/**
 * Runs `fn`; when it throws, reports the failure and runs it exactly once more. Returns true when one of the two
 * runs succeeded, false when both failed (both failures are reported). Never throws: callers use it for
 * best-effort writes whose answer to the client does not depend on the outcome (security M5 re-check L-1).
 */
export async function retryOnce(
  fn: () => Promise<unknown>,
  onFailure: (err: unknown, attempt: 1 | 2) => void,
): Promise<boolean> {
  for (const attempt of [1, 2] as const) {
    try {
      await fn();
      return true;
    } catch (err) {
      onFailure(err, attempt);
    }
  }
  return false;
}
