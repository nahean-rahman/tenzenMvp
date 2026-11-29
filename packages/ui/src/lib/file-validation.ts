/**
 * Client-side upload validation (D-25 J5): images <= 10 MB (jpg, png, webp), documents <= 20 MB (pdf).
 * No antivirus scan in V1 (known issue). The server MUST re-validate; this is only for fast feedback.
 */
export const MB = 1024 * 1024;

export interface FileRule {
  /** Human label used in messages. */
  kind: "image" | "document";
  mimeTypes: readonly string[];
  extensions: readonly string[];
  maxBytes: number;
}

export const IMAGE_RULE: FileRule = {
  kind: "image",
  mimeTypes: ["image/jpeg", "image/png", "image/webp"],
  extensions: ["jpg", "jpeg", "png", "webp"],
  maxBytes: 10 * MB,
};
export const DOCUMENT_RULE: FileRule = {
  kind: "document",
  mimeTypes: ["application/pdf"],
  extensions: ["pdf"],
  maxBytes: 20 * MB,
};
export const DEFAULT_FILE_RULES: readonly FileRule[] = [IMAGE_RULE, DOCUMENT_RULE];

export interface FileLike {
  name: string;
  type: string;
  size: number;
}

export type FileValidation =
  | { ok: true; rule: FileRule }
  | { ok: false; code: "unsupported_type" | "too_large" | "empty"; message: string };

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
}

function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}

/** Human list of accepted types, e.g. "JPG, PNG, WebP or PDF". */
export function describeRules(rules: readonly FileRule[] = DEFAULT_FILE_RULES): string {
  const names = rules.flatMap((r) =>
    r.extensions.filter((e) => e !== "jpeg").map((e) => (e === "webp" ? "WebP" : e.toUpperCase())),
  );
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`
    : (names[0] ?? "");
}

export function describeLimits(rules: readonly FileRule[] = DEFAULT_FILE_RULES): string {
  return rules
    .map((r) => `${r.kind === "image" ? "images" : "documents"} up to ${r.maxBytes / MB} MB`)
    .join(", ");
}

/** The MIME type must match a rule; the extension must agree (a .pdf named file with image/png is refused). */
export function validateFile(
  file: FileLike,
  rules: readonly FileRule[] = DEFAULT_FILE_RULES,
): FileValidation {
  const ext = extensionOf(file.name);
  const rule = rules.find((r) => r.mimeTypes.includes(file.type) && r.extensions.includes(ext));
  if (!rule) {
    return {
      ok: false,
      code: "unsupported_type",
      message: `Unsupported type. Use ${describeRules(rules)}.`,
    };
  }
  if (file.size === 0) return { ok: false, code: "empty", message: "This file is empty." };
  if (file.size > rule.maxBytes) {
    return {
      ok: false,
      code: "too_large",
      message: `File is ${formatBytes(file.size)}. The limit for ${rule.kind === "image" ? "images" : "documents"} is ${rule.maxBytes / MB} MB.`,
    };
  }
  return { ok: true, rule };
}
