// What a route shows when its loader or render fails, or when no page matches, if the route has no screen of its own.
// Guest pages (/s/...) get the bilingual screens; everything else keeps TanStack's plain defaults (the admin routes
// bring their own error screens). Set in src/router.tsx.
import { ErrorComponent, useRouterState } from '@tanstack/react-router'
import type { ErrorComponentProps } from '@tanstack/react-router'
import {
  GuestNotFound,
  GuestRouteError,
} from './routes/s.$token/-guest/GuestRouteError'
import { isGuestPath } from './routes/s.$token/-guest/route-failure'

function useIsGuestPage(): boolean {
  return useRouterState({
    select: (state) => isGuestPath(state.location.pathname),
  })
}

export function DefaultRouteError(props: ErrorComponentProps) {
  return useIsGuestPage() ? (
    <GuestRouteError {...props} />
  ) : (
    <ErrorComponent {...props} />
  )
}

export function DefaultNotFound() {
  return useIsGuestPage() ? <GuestNotFound /> : <p>Not Found</p>
}
