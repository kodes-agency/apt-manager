// Which requests the CSRF middleware in src/start.ts checks (P0.4 check 7). Pure.

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])
// Server-to-server callers send no Origin; each route checks its own secret header instead.
const WEBHOOK_PREFIX = '/webhooks/'

export interface CsrfRequestInfo {
  readonly handlerType: 'serverFn' | 'router'
  readonly method: string
  readonly pathname: string
}

export function shouldCheckCsrf(info: CsrfRequestInfo): boolean {
  if (info.handlerType === 'serverFn') return true
  if (SAFE_METHODS.has(info.method.toUpperCase())) return false
  return !info.pathname.startsWith(WEBHOOK_PREFIX)
}
