// The web app manifest and the icons in public/ (made by scripts/make-icons.ts), in one place: the root page head
// links them (src/routes/__root.tsx), the script writes them, and the service worker keeps the ones every page head
// names (HEAD_FILES in public/sw.js, compared in src/platform/service-worker-lists.test.ts). Decision 166.

export const WEB_MANIFEST_PATH = '/manifest.webmanifest'

export const ICON_FILES = {
  favicon: '/icons/favicon.svg',
  favicon32: '/icons/favicon-32.png',
  any192: '/icons/icon-192.png',
  any512: '/icons/icon-512.png',
  maskable512: '/icons/icon-maskable-512.png',
  appleTouch: '/icons/apple-touch-icon.png',
} as const

/**
 * The browser bar's colour and the manifest's theme and background: the page's limestone (`--paper` in
 * src/ui/styles/tokens.css; scripts/icons.test.ts checks they agree), so the bar runs into the page.
 */
export const THEME_COLOUR = '#f4f1ea'

/** What every page's head names, and so the service worker keeps with each saved page. */
export const HEAD_FILES: readonly string[] = [
  WEB_MANIFEST_PATH,
  ICON_FILES.favicon,
  ICON_FILES.favicon32,
  ICON_FILES.appleTouch,
]
