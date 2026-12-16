import { useEffect, useState } from 'react'
import { useLocation, useRouter } from '@tanstack/react-router'
import { ownerWorker, onOwnerInbox } from '#/pwa/owner-device'
import { refreshOwnerBadge } from './use-phone'
import { getOwnerStatus } from '#/server/admin/owner-status'
import { Button, Notice, Stack } from '#/ui'

function reloadOnReturn(path: string) {
  return [
    '/admin',
    '/admin/',
    '/admin/alerts',
    '/admin/problems',
    '/admin/activity',
  ].includes(path)
}
function editingProblem(path: string) {
  return (
    path === '/admin/problems' &&
    !!document.querySelector('[data-problem-note]')
  )
}

/** PWA support is optional. Refusing permission or private browsing must never block the admin. */
export function OwnerDevice({
  open,
  refreshedAt,
  pushEnabled,
}: {
  readonly open: number
  readonly refreshedAt: number
  readonly pushEnabled: boolean
}) {
  const { pathname } = useLocation()
  const router = useRouter()
  const [offline, setOffline] = useState(false)
  const [estiReminder, setEstiReminder] = useState(false)
  useEffect(() => {
    if ('serviceWorker' in navigator) void ownerWorker().catch(() => undefined)
    const announce = () => setOffline(!navigator.onLine)
    announce()
    window.addEventListener('online', announce)
    window.addEventListener('offline', announce)
    return () => {
      window.removeEventListener('online', announce)
      window.removeEventListener('offline', announce)
    }
  }, [])
  useEffect(() => {
    // A worker push may have set a badge between two equal loader counts.
    // Notifications checks the pairing itself. Everywhere else, verify it before publishing.
    if (!pushEnabled || pathname === '/admin/notifications') return
    // Keep the badge independent of route reloads, which can discard drafts.
    let controller: AbortController | undefined
    const verify = (event?: Event) => {
      controller?.abort()
      if (document.hidden || !navigator.onLine) return
      // A route refresh already verifies when its loader finishes.
      if (event && reloadOnReturn(pathname) && !editingProblem(pathname)) return
      controller = new AbortController()
      void refreshOwnerBadge(controller.signal).catch(() => undefined)
    }
    verify()
    window.addEventListener('online', verify)
    document.addEventListener('visibilitychange', verify)
    return () => {
      controller?.abort()
      window.removeEventListener('online', verify)
      document.removeEventListener('visibilitychange', verify)
    }
  }, [open, pathname, refreshedAt, pushEnabled])

  useEffect(() => {
    // Never interrupt edits or run the ЕСТИ planner on focus. Defer a pending refresh
    // of Problems until all note editors close, including after a notification tap.
    let pending: MutationObserver | undefined
    const resume = () => {
      if (editingProblem(pathname)) {
        if (!pending) {
          pending = new MutationObserver(resume)
          pending.observe(document.body, { childList: true, subtree: true })
        }
        return
      }
      pending?.disconnect()
      pending = undefined
      if (!document.hidden && navigator.onLine && reloadOnReturn(pathname))
        void router.invalidate()
    }
    const stop = onOwnerInbox(
      (path) => {
        if (path !== pathname) return
        if (pathname === '/admin/esti') {
          setEstiReminder(true)
          return
        }
        resume()
      },
      async () => {
        const session = await getOwnerStatus({
          signal: AbortSignal.timeout(2000),
        })
        return (
          session.signedIn &&
          session.secondFactorReady &&
          !session.secondFactorOff
        )
      },
    )
    if (pathname !== '/admin/esti') setEstiReminder(false)
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      pending?.disconnect()
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
      stop?.()
    }
  }, [pathname, router])
  if (!offline && estiReminder && pathname === '/admin/esti')
    return (
      <Notice tone="info" title="New ЕСТИ reminder">
        <Stack gap="sm">
          <span>
            Finish any edits, then refresh to check the latest registrations.
          </span>
          <div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                void router.invalidate().then(() => setEstiReminder(false))
              }
            >
              Refresh ЕСТИ
            </Button>
          </div>
        </Stack>
      </Notice>
    )
  return offline ? (
    <Notice tone="warning" title="You’re offline">
      Reconnect before making changes. These details may be out of date.
    </Notice>
  ) : null
}
