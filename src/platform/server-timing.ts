// How long the server took for one request, sent back in the standard `Server-Timing` response header so the
// browser's network panel (and a field measurement) can tell server time from network time on a slow guest page.
// Only the total is sent: no query counts, no route names, nothing that describes how the app works inside.
export const SERVER_TIMING_HEADER = 'server-timing'

/** The header value for a duration in milliseconds, e.g. `total;dur=12.3`. A bad duration gives 0. */
export function serverTimingValue(milliseconds: number): string {
  const safe =
    Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : 0
  return `total;dur=${safe.toFixed(1)}`
}
