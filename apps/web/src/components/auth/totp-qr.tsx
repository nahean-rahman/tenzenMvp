"use client";
import QRCode from "qrcode";
import { useMemo } from "react";

/**
 * QR code for the otpauth:// enrolment URI (WF-057). Rendered as an inline SVG from the module matrix computed by
 * `qrcode` (pinned 1.5.4), so nothing is injected as HTML and the colours are tokens (ink on surface-raised).
 */
export function TotpQr({ uri, size = 184 }: { uri: string; size?: number }) {
  const matrix = useMemo(() => {
    try {
      const qr = QRCode.create(uri, { errorCorrectionLevel: "M" });
      return { n: qr.modules.size, data: qr.modules.data };
    } catch {
      return null;
    }
  }, [uri]);
  if (!matrix) return null;
  const quiet = 4;
  const total = matrix.n + quiet * 2;
  let path = "";
  for (let y = 0; y < matrix.n; y++) {
    for (let x = 0; x < matrix.n; x++) {
      if (matrix.data[y * matrix.n + x]) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    }
  }
  return (
    <svg
      role="img"
      aria-label="QR code for your authenticator app. If you can't scan it, use the setup key below."
      viewBox={`0 0 ${total} ${total}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="rounded-md border border-line bg-surface-raised"
      data-testid="totp-qr"
    >
      <rect width={total} height={total} fill="var(--surface-raised)" />
      <path d={path} fill="var(--ink)" />
    </svg>
  );
}

/** The base32 secret from an otpauth URI, grouped in fours for manual entry. */
export function setupKeyFromUri(uri: string): string | null {
  try {
    const secret = new URL(uri).searchParams.get("secret");
    return secret ? secret.replace(/(.{4})/g, "$1 ").trim() : null;
  } catch {
    return null;
  }
}
