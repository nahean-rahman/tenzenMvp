// SEO-03: when a public detail page (`/p`, `/s`, `/collections`, `/help/:article`) cannot load its data (database or
// service failure, or the caller is over the public-read budget), it answers 5xx through app/error.tsx (WF-123)
// instead of a 200 error state: a 200 with `noindex` could drop indexed pages during a short outage, and a 200 titled
// "Page not found" is a soft error. Real "not available" states keep their 404 / noindex.

/** Thrown by a public page whose loader failed; Next answers 500 and renders app/error.tsx. */
export class PublicPageLoadError extends Error {
  /**
   * The loader's `ERR-` reference (already logged with the cause) without its prefix, as the digest: error.tsx shows
   * `ERR-` plus its start, so support can match the server log line.
   */
  readonly digest: string | undefined;
  constructor(scope: string, ref: string) {
    super(`${scope} could not be loaded (${ref})`);
    this.name = "PublicPageLoadError";
    this.digest = /^ERR-[0-9A-F]+$/.test(ref) ? ref.slice(4) : undefined;
  }
}

export function failPublicPageLoad(scope: string, ref: string): never {
  throw new PublicPageLoadError(scope, ref);
}
