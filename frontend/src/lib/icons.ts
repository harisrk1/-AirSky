/**
 * Map icons as inline SVG data URLs. They are drawn white and used as masks,
 * so deck.gl can tint them per aircraft/ship (cyan = normal, amber = degraded GPS…).
 * All icons point north; deck.gl rotates them by track/course.
 */

const svg = (body: string, size = 64) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">${body}</svg>`,
  )}`

/** Top-down airliner silhouette. */
export const PLANE_ICON = {
  id: 'plane',
  url: svg(
    '<path fill="#fff" d="M32 3c2.2 0 3.6 2.4 3.6 5.6v15.2l21.6 12.8v5.6L35.6 35.6v13.6l7.2 5.2V59L32 56l-10.8 3v-4.6l7.2-5.2V35.6L6.8 42.2v-5.6l21.6-12.8V8.6C28.4 5.4 29.8 3 32 3z"/>',
  ),
  width: 64,
  height: 64,
  anchorY: 32,
  mask: true,
}

/** Ship hull seen from above (pointed bow). */
export const SHIP_ICON = {
  id: 'ship',
  url: svg('<path fill="#fff" d="M32 4l11 16v36c0 2.2-1.8 4-4 4H25c-2.2 0-4-1.8-4-4V20z"/><path fill="#000" fill-opacity=".35" d="M26 30h12v6H26z"/>'),
  width: 64,
  height: 64,
  anchorY: 32,
  mask: true,
}

/** Ship that is not moving: a circle (no meaningful heading). */
export const SHIP_STOPPED_ICON = {
  id: 'ship-stopped',
  url: svg('<circle cx="32" cy="32" r="14" fill="#fff"/><circle cx="32" cy="32" r="6" fill="#000" fill-opacity=".35"/>'),
  width: 64,
  height: 64,
  anchorY: 32,
  mask: true,
}

