# Design sources (bundled from the approved claude.ai artifacts on 29 Nov 2026)

| Path | Source | Notes |
|---|---|---|
| `wireframes/WF-001 … WF-132 *.dc.html` | Artifact "Tenzen.shop V1 Wireframes" (https://claude.ai/artifact/48NCx4bv51fSdVAAbHQhWw) | 132 screens, byte-identical to the artifact (sha256 verified for a sample at bundling time). Open any file in a browser. |
| `wireframes/Main.dc.html`, `wireframes/canvas.json` | Same artifact | Index canvas of all screens, not a screen. |
| `tokens/tokens.json`, `tokens/tokens.css`, `tokens/fonts/` | Wireframe artifact's design system copy | **Canonical.** Display font is Plus Jakarta Sans, matching spec 02 and the V1 handover decision ("Display typography switched from Outfit to Plus Jakarta Sans"). |
| `system/README.md` | Artifact "Tenzen" design system (https://claude.ai/artifact/1rE7JM8MQnS2b4FHTCH2yf) | Content voice, colour, contrast, typography, layout, imagery, icon and logo rules. Binding for UI work. |
| `system/components/bundle.{js,css}`, `index.d.ts` | Same | Reference React 18 components (Button, Badge, DataTable, SideNav, TopBar, StatCard …). Re-implement them in the app's component library; do not ship the bundle as-is. |
| `system/design-system.json` | Same | Manifest: asset groups, Lucide icon list, change log. |
| `system/tokens.stale-outfit.css` | Same | **Do not use.** An older tokens.css that still names Outfit, kept for traceability. |

Logo SVGs (`tenzen-mark.svg`, `tenzen-logo.svg`, `tenzen-logo-inverse.svg`) and the icon SVGs are stored as blobs in the design-system artifact and could not be exported as files. Use Lucide for icons. Kickoff asks the founder for the logo files.
