// Handwritten Beds24 API V2 replies for GET /authentication/token, written from docs/research/beds24-api.md section 1
// (GS example `{ token, expiresIn: 86400 }`). Not recorded from the real account: replace with recorded replies
// after P0.2. Fields marked `// guessed:` are not in the docs.

/** A fresh access token, valid 24 h. The token value is a made-up placeholder of the documented length. */
export const tokenReply = {
  token: 'T'.repeat(160),
  expiresIn: 86400,
} as const

/** A second token, for "the cache refreshed" assertions. */
export const secondTokenReply = {
  token: 'U'.repeat(160),
  expiresIn: 86400,
} as const

/**
 * A refused refresh token (expired after 30 days unused, or revoked).
 * guessed: the status code (400 or 401) and this body shape; the docs only show the success reply.
 */
export const refreshRejectedReply = {
  success: false, // guessed: Beds24 error replies carry `success: false`
  type: 'error', // guessed
  code: 401, // guessed
  error: 'Token not valid', // guessed: free vendor text, must never reach our errors or logs
} as const
