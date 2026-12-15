import { useEffect, useState } from 'react'
import { useLocation, useRouter } from '@tanstack/react-router'
import { ownerWorker, setOwnerBadge } from '#/pwa/owner-device'
import { Notice } from '#/ui'

/** PWA support is optional. Refusing permission or private browsing must never block the admin. */
export function OwnerDevice({ open }: { readonly open: number }) {
  const { pathname } = useLocation()
  const router = useRouter()
  const [offline, setOffline] = useState(false)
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
    void setOwnerBadge(open).catch(() => undefined)
  }, [open, pathname])

  useEffect(() => {
    // Only refresh read-only lists automatically. Never interrupt edits or run the ЕСТИ planner on focus.
    const resume = () => {
      if (
        !document.hidden &&
        navigator.onLine &&
        [
          '/admin',
          '/admin/',
          '/admin/alerts',
          '/admin/problems',
          '/admin/activity',
        ].includes(pathname)
      )
        void router.invalidate()
    }
    const notified = (event: MessageEvent<unknown>) => {
      if (
        event.origin === location.origin &&
        (event.data as { type?: string } | null)?.type === 'owner-inbox'
      )
        resume()
    }
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    if ('serviceWorker' in navigator)
      navigator.serviceWorker.addEventListener('message', notified)
    return () => {
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
      if ('serviceWorker' in navigator)
        navigator.serviceWorker.removeEventListener('message', notified)
    }
  }, [pathname, router])
  return offline ? (
    <Notice tone="warning" title="You’re offline">
      Reconnect before making changes. These details may be out of date.
    </Notice>
  ) : null
}
