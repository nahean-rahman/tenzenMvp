// Runs before hydration (Next.js instrumentation-client): the unsaved-changes Back guard must register its popstate
// listener before the App Router's own, so it can stop the router from rendering the previous entry while a form has
// unsaved changes (T4-15, BR-RFQ-16; packages/ui/src/lib/back-guard.ts). Subpath import keeps the UI barrel out of
// this early chunk.
import { installBackGuard } from "@tenzen/ui/back-guard";

installBackGuard();
