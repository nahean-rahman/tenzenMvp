import { ImageResponse } from "next/og";

// SEO-06 / ADR-007 §3: the site-wide default Open Graph image (1200×630 PNG), used by every public page that has no
// image of its own (server/seo/metadata.ts DEFAULT_OG_IMAGE). No brand asset exists yet (B-03), so it is the wordmark
// as text on the brand colours from design/tokens (night-deep, on-night, brand-orange). Built once at build time.
export const dynamic = "force-static";

const OG_SIZE = { width: 1200, height: 630 } as const;

export function GET() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "0 96px",
        background: "#212323",
        color: "#f6f7f7",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
        <div
          style={{
            width: 96,
            height: 96,
            borderRadius: 9999,
            background: "#ee6c29",
            display: "flex",
          }}
        />
        <div style={{ fontSize: 112, fontWeight: 700, letterSpacing: "-0.02em" }}>Tenzen.shop</div>
      </div>
      <div style={{ marginTop: 40, fontSize: 44, color: "#9a9d9d", display: "flex" }}>
        B2B marketplace for verified Bangladeshi manufacturers and exporters
      </div>
    </div>,
    OG_SIZE,
  );
}
