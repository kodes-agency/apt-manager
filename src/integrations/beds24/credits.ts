// Beds24's credit headers (default 100 credits per 5 minutes per account). The SPEC and the wiki name them
// differently (docs/research/beds24-api.md section 2, CONFLICT), so both spellings are read.

export interface Beds24Credits {
  readonly remaining: number | null
  readonly resetsInSeconds: number | null
  readonly requestCost: number | null
}

const HEADER_NAMES = {
  remaining: ['x-fivemincreditlimit-remaining', 'x-five-min-limit-remaining'],
  resetsInSeconds: [
    'x-fivemincreditlimit-resetsin',
    'x-five-min-limit-resets-in',
  ],
  requestCost: ['x-requestcost', 'x-request-cost'],
} as const

const NUMBER = /^\d{1,9}(\.\d{1,4})?$/

function numberFrom(
  headers: Headers,
  names: ReadonlyArray<string>,
): number | null {
  const value = names
    .map((name) => headers.get(name)?.trim())
    .find((v) => v !== undefined && NUMBER.test(v))
  return value === undefined ? null : Number(value)
}

/** The credits a reply reports, or null when it carries none of the headers. */
export function creditsOf(headers: Headers): Beds24Credits | null {
  const credits = {
    remaining: numberFrom(headers, HEADER_NAMES.remaining),
    resetsInSeconds: numberFrom(headers, HEADER_NAMES.resetsInSeconds),
    requestCost: numberFrom(headers, HEADER_NAMES.requestCost),
  }
  const hasAny = Object.values(credits).some((v) => v !== null)
  return hasAny ? Object.freeze(credits) : null
}
