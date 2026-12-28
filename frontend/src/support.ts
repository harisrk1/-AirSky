/**
 * The "Support AIRSKY" link, in one place for all three pages (the game's score screen, the end of
 * the 3D story and the 2D map's About page).
 *
 * Set it here, or without touching code as a GitHub repository variable named SUPPORT_URL
 * (Settings → Secrets and variables → Actions → Variables); the demo build passes that in as
 * VITE_SUPPORT_URL. Any https page works: Patreon, GitHub Sponsors, Buy Me a Coffee, Ko-fi.
 * While it is empty, every support link stays hidden.
 */
const DEFAULT_SUPPORT_URL = ''

export const SUPPORT_URL: string = (import.meta.env.VITE_SUPPORT_URL as string | undefined)?.trim() || DEFAULT_SUPPORT_URL

/** The address to link to, or null when there is none or it isn't a plain https web address. */
export function supportUrl(url: string = SUPPORT_URL): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password ? u.href : null
  } catch {
    return null
  }
}

/**
 * Point every `a[data-support]` at the support page, and show it and any `[data-support-wrap]`
 * around it; with no address, hide them all.
 */
export function wireSupport(root: ParentNode = document, url: string = SUPPORT_URL) {
  const href = supportUrl(url)
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[data-support]')) {
    a.hidden = !href
    if (!href) continue
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener'
  }
  for (const el of root.querySelectorAll<HTMLElement>('[data-support-wrap]')) el.hidden = !href
}
