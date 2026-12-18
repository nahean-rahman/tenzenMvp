import type { LegalText } from "./types";

/**
 * The cookies and browser storage the app really sets (checked against the code; legal-texts.test.ts pins the storage
 * keys to the modules that write them). Better Auth names its cookies `better-auth.<name>` with the `__Secure-` prefix
 * on https hosts. No analytics, advertising or third-party cookie is set (BR-MKT-01/03: no GA4 or Meta, PostHog only on
 * staging and not configured).
 */
export const COOKIE_NAMES = {
  session: "__Secure-better-auth.session_token",
  dontRemember: "__Secure-better-auth.dont_remember",
  twoFactor: "__Secure-better-auth.two_factor",
  trustDevice: "__Secure-better-auth.trust_device",
} as const;

export const STORAGE_KEYS = {
  recentSearches: "tz.recentSearches",
  guestRecentlyViewed: "tenzen.recentlyViewed.v1",
  sidebarCollapsed: "tz.sidebarCollapsed",
  slashShortcut: "tenzen.shortcuts.slash",
  pendingVerification: "tz.pendingVerification",
  resumeMarker: "tenzen.resume-marker",
} as const;

export const COOKIES: LegalText = {
  summary:
    "Tenzen.shop uses only the cookies needed to sign you in and keep your account secure. We do not use analytics, advertising or social-media cookies, and no third party sets cookies through our pages.",
  sections: [
    {
      id: "about",
      heading: "About this policy",
      blocks: [
        "This policy explains the cookies and similar browser storage (local storage and session storage) used by the Tenzen.shop marketplace, operated by [Company legal name]. It adds to our [Privacy Policy](/legal/privacy).",
        "A cookie is a small text file a website stores in your browser. Local storage and session storage are similar features that keep data in your browser; session storage is cleared when you close the tab.",
      ],
    },
    {
      id: "approach",
      heading: "Our approach",
      blocks: [
        "We use only cookies that are strictly necessary to provide the service you ask for: signing in, keeping you signed in, and two-step verification. The law does not require consent for strictly necessary cookies, so we do not show a cookie banner.",
        "We do not use analytics, advertising, tracking or social-media cookies, and our pages load no third-party tracking scripts. If we ever want to use analytics or marketing cookies, we will update this policy first and ask for your consent before setting them where the law requires it, with a way to change your choice at any time.",
      ],
    },
    {
      id: "cookies",
      heading: "Cookies we set",
      blocks: [
        "All of these cookies are first-party (set by Tenzen.shop only), sent only over HTTPS, and cannot be read by scripts in the page (HttpOnly). They are not shared with other sites.",
        {
          rows: [
            {
              term: COOKIE_NAMES.session,
              detail:
                "Keeps you signed in. If you choose to stay signed in, it lasts until 7 days after you last used the Platform; otherwise it is deleted when you close your browser. Deleted when you sign out.",
            },
            {
              term: COOKIE_NAMES.dontRemember,
              detail:
                "Records that you chose not to stay signed in, so your sign-in ends with the browser session. Deleted when you close your browser.",
            },
            {
              term: COOKIE_NAMES.twoFactor,
              detail:
                "Links the two steps of a sign-in when two-step verification is on. Lasts 10 minutes.",
            },
            {
              term: COOKIE_NAMES.trustDevice,
              detail:
                'Set only if you tick "Trust this device" during two-step verification, so this browser can skip the code. Lasts 30 days.',
            },
          ],
        },
        "Our hosting provider, Vercel, may also set a short-lived, strictly necessary security cookie when it checks that traffic comes from a real browser, for example while protecting the site from an attack.",
      ],
    },
    {
      id: "storage",
      heading: "Browser storage we use",
      blocks: [
        "These items are kept in your own browser to make the Platform work the way you set it up. They contain no advertising or tracking identifiers.",
        {
          rows: [
            {
              term: `${STORAGE_KEYS.recentSearches} (local storage)`,
              detail:
                "Your recent searches, shown when you open search. Never sent to us. Kept until you clear them or your browser data.",
            },
            {
              term: `${STORAGE_KEYS.guestRecentlyViewed} (local storage)`,
              detail:
                "When you are not signed in: up to 10 products you viewed recently, with the time of each view. When you sign in, the list is added to your account's recently viewed products and removed from the browser.",
            },
            {
              term: `${STORAGE_KEYS.sidebarCollapsed} (local storage)`,
              detail: "Whether you collapsed the side menu in your workspace.",
            },
            {
              term: `${STORAGE_KEYS.slashShortcut} (local storage)`,
              detail: 'Whether the "/" keyboard shortcut for search is on.',
            },
            {
              term: `${STORAGE_KEYS.pendingVerification} (session storage)`,
              detail:
                "The e-mail address you are verifying, so it never has to appear in a web address. Cleared when you close the tab or finish verifying.",
            },
            {
              term: `${STORAGE_KEYS.resumeMarker} (session storage)`,
              detail:
                "Remembers the action you started (for example saving a product) before you were asked to sign in, so it can continue afterwards. Removed once used.",
            },
          ],
        },
      ],
    },
    {
      id: "control",
      heading: "How to control cookies and storage",
      blocks: [
        "You can delete or block cookies and site data in your browser settings. If you block the cookies above, you will not be able to sign in. Clearing site data for Tenzen.shop removes everything listed on this page from that browser.",
      ],
    },
    {
      id: "changes",
      heading: "Changes and contact",
      blocks: [
        "We will update this policy, and its effective date, before we add any new cookie or storage item. Questions: [contact e-mail].",
      ],
    },
  ],
};
