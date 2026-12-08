// What a link button may open (wave 8). Only three kinds of address, each checked by its exact shape:
// - `https:` pages (a maps link such as "Open in Maps", spec 3.5), with a host and no user name or password;
// - `tel:` numbers (digits, spaces, brackets, dashes, a leading +);
// - `geo:` points (latitude,longitude, an optional zoom), because the spec's example is a maps link. iOS ignores
//   `geo:`, so the editor suggests an https maps link first.
// Everything else is refused: `javascript:`, `data:`, `http:`, relative paths, and any address with spaces or control
// characters (browsers drop a tab inside "java\tscript:").
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export const MAX_LINK_LENGTH = 2_000

export type LinkProblem = 'empty' | 'too_long' | 'not_allowed'

const TEL = /^tel:\+?[0-9][0-9 ()-]{2,24}$/
const GEO =
  /^geo:(-?\d{1,3}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)(?:\?z=\d{1,2})?$/
// Nothing a browser would strip or read in a surprising way: spaces, control characters, quotes, angle brackets.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /[\s\u0000-\u001f\u007f"'<>\\`]/

function isGeoPoint(url: string): boolean {
  const match = GEO.exec(url)
  if (match === null) return false
  const latitude = Number(match[1])
  const longitude = Number(match[2])
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
}

function isHttpsPage(url: string): boolean {
  // `https:///x` would parse with `x` as the host; a real address has its host right after the slashes.
  if (!/^https:\/\/[^/]/.test(url)) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.hostname !== '' &&
    parsed.username === '' &&
    parsed.password === ''
  )
}

/** The address as stored (trimmed), or why it is refused. */
export function checkLinkUrl(value: string): Result<string, LinkProblem> {
  const url = value.trim()
  if (url === '') return err('empty')
  if (url.length > MAX_LINK_LENGTH) return err('too_long')
  if (url.startsWith('tel:'))
    return TEL.test(url) ? ok(url) : err('not_allowed')
  if (UNSAFE_CHARACTERS.test(url)) return err('not_allowed')
  if (url.startsWith('geo:'))
    return isGeoPoint(url) ? ok(url) : err('not_allowed')
  return isHttpsPage(url) ? ok(url) : err('not_allowed')
}

/** Whether a link opens a web page (a new tab) rather than the phone's dialler or maps app. */
export function isWebLink(url: string): boolean {
  return url.startsWith('https://')
}
