import { headers } from "next/headers";

/**
 * JSON-LD structured data block (ADR-007 §6). Serialised server-side with `<` escaped as `<`, so a value can
 * never close the script element. Objects are built from the public DTOs shown on the page, never raw rows.
 * Browsers do not execute `type="application/ld+json"`, but the M1 CSP rule (security R2-02, `@WF-131`) is that every
 * rendered `<script>` carries the per-request nonce, so the block takes the `x-nonce` request header set by proxy.ts.
 */
export async function JsonLd({ data, id }: { data: Record<string, unknown>; id?: string }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return (
    <script
      type="application/ld+json"
      nonce={nonce}
      {...(id ? { "data-testid": id } : {})}
      dangerouslySetInnerHTML={{ __html: json }}
    />
  );
}
