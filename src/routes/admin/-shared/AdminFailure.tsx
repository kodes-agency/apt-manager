// The admin's answers when a server function call throws (final review ADM-9 and ADM-12): the "Sign in again" link,
// and the error and pending components every admin route uses. Plain words from failure.ts; the raw error is never
// shown (it can hold a database message).
import { useRouter } from '@tanstack/react-router'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { Button, Cluster, LinkButton, LoadingText, Notice } from '#/ui'
import { FAILURE_WORDS, SIGN_IN_PATH, classifyFailure } from './failure'

/** A full page load to the sign-in page: the old session's page state is of no use any more. */
export function SignInAgainLink() {
  return (
    <LinkButton href={SIGN_IN_PATH} variant="primary" size="sm">
      Sign in again
    </LinkButton>
  )
}

/** A route's loader (or render) failed: what happened in plain words, a retry, and sign-in on an ended session. */
export function AdminRouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  const kind = classifyFailure(error)
  const retry = async () => {
    reset()
    await router.invalidate()
  }
  return (
    <section aria-labelledby="admin-error-heading">
      <Notice
        tone="danger"
        announce="assertive"
        title={<span id="admin-error-heading">This page could not load</span>}
        actions={
          <Cluster gap="sm">
            {kind === 'session' ? (
              <SignInAgainLink />
            ) : (
              <Button variant="primary" size="sm" onClick={retry}>
                Try again
              </Button>
            )}
          </Cluster>
        }
      >
        {FAILURE_WORDS[kind]}
      </Notice>
    </section>
  )
}

/** While a route's loader runs longer than the router's pending delay. */
export function AdminRoutePending() {
  return <LoadingText>Loading the page…</LoadingText>
}
