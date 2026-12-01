// `Server-Timing` for the catalog and search responses (ADR-006 §10, API_REFERENCE "Caching"): the server time of
// the handler, so the performance lane can read p95 from responses. Catalog JSON stays `Cache-Control: no-store`.
export function serverTiming(startedAt: number, name = "app"): Record<string, string> {
  return { "Server-Timing": `${name};dur=${(performance.now() - startedAt).toFixed(1)}` };
}
