// Security R2-02 (T1-20): pages run under a nonce-based CSP without 'unsafe-eval'. Zod 4 compiles object parsers
// with `new Function` and probes for it when an object schema is created; under the CSP that probe is blocked and
// reported as a violation. In the browser, run Zod without JIT so it never calls `new Function`. The server keeps the
// JIT (no CSP applies there). Imported first by index.ts and by every module that creates a schema: the package is
// side-effect free apart from this file (perf M4 P1), so a bundle that skips the index barrel still runs it before any
// schema is defined. It imports `config` alone (not the `z` namespace), so pages without schemas do not ship Zod.
import { config } from "zod";

if (typeof window !== "undefined") config({ jitless: true });
