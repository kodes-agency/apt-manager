import { isRowId } from './ids'

/** The closed set of destinations that alert messages can contain. */
export function isAlertPath(path: string): boolean {
  const [empty, root, ...rest] = path.split('/')
  if (empty !== '' || root !== 'admin') return false
  if (rest.length === 0) return true
  const [page, id] = rest
  if (rest.length === 1)
    return (
      page === 'alerts' ||
      page === 'settings' ||
      page === 'problems' ||
      page === 'esti'
    )
  return rest.length === 2 && page === 'stays' && isRowId(id)
}

/** Only owner alert destinations and the passkey setup page can survive a sign-in.
 * The ordinary landing page needs no return parameter. */
export function ownerReturnPath(path: unknown): string | undefined {
  if (typeof path !== 'string' || path === '/admin') return undefined
  return path === '/admin/security' || isAlertPath(path) ? path : undefined
}
