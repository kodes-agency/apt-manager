// Where the Beds24 access token is kept between calls and restarts. Fetching a token costs Beds24 credits, so it is
// cached until shortly before it expires (24 h). The Postgres version is in postgres-token-store.ts.

export interface AccessToken {
  readonly token: string
  readonly expiresAt: Date
}

export interface TokenStore {
  /** The last saved token, or null. May be expired; the cache checks. */
  readonly get: () => Promise<AccessToken | null>
  readonly set: (token: AccessToken) => Promise<void>
}

const copyOf = (token: AccessToken): AccessToken =>
  Object.freeze({ token: token.token, expiresAt: new Date(token.expiresAt) })

/** In-memory store: for tests, local runs without a database, and as the cache's own layer. */
export function createMemoryTokenStore(
  initial: AccessToken | null = null,
): TokenStore {
  let saved = initial === null ? null : copyOf(initial)
  return Object.freeze({
    get: async () => (saved === null ? null : copyOf(saved)),
    set: async (token: AccessToken) => {
      saved = copyOf(token)
    },
  })
}
