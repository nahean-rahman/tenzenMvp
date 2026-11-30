/**
 * JSON-LD structured data block (ADR-007 §6). Serialised server-side with `<` escaped as `<`, so a value can
 * never close the script element. Objects are built from the public DTOs shown on the page, never raw rows.
 * `type="application/ld+json"` is a data block: browsers do not execute it, so the CSP nonce is not needed.
 */
export function JsonLd({ data, id }: { data: Record<string, unknown>; id?: string }) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return (
    <script
      type="application/ld+json"
      {...(id ? { "data-testid": id } : {})}
      dangerouslySetInnerHTML={{ __html: json }}
    />
  );
}
