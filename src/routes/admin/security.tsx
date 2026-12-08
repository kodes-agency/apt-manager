// Owner security: the authenticator app's state (on from the owner set-up, see create-owner.ts) and passkeys.
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import type { SubmitEvent } from 'react'
import { authClient } from '#/platform/auth/client'
import {
  Button,
  Card,
  EmptyState,
  Heading,
  LoadingText,
  Notice,
  Stack,
  Text,
  TextField,
} from '#/ui'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/security')({
  head: () => ({ meta: [{ title: 'Security · admin' }] }),
  component: Security,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function Security() {
  const { secondFactorReady } = Route.useRouteContext()
  return (
    <Stack as="section" gap="lg" labelledBy="security-heading">
      <Heading level={1} id="security-heading" kicker="Owner account">
        Security
      </Heading>
      <AuthenticatorSection isReady={secondFactorReady} />
      <PasskeySection />
    </Stack>
  )
}

function AuthenticatorSection({ isReady }: { isReady: boolean }) {
  return (
    <Card as="article" title="Authenticator app">
      {isReady ? (
        <Text>
          On. Signing in with the password asks for a code from the app, or a
          recovery code. It was set up with the owner account and stays on.
        </Text>
      ) : (
        <Notice tone="danger" announce="none">
          Off for this account, so the admin stays closed. The owner account has
          to be created again.
        </Notice>
      )}
    </Card>
  )
}

interface PasskeyRow {
  readonly id: string
  readonly name?: string | null
  readonly createdAt?: Date | string | null
}

function PasskeySection() {
  const [passkeys, setPasskeys] = useState<readonly PasskeyRow[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [isAdded, setIsAdded] = useState(false)
  const [isBusy, setIsBusy] = useState(false)

  const load = useCallback(async () => {
    const result = await authClient.passkey.listUserPasskeys()
    setPasskeys(result.data ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const add = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setMessage(null)
    setIsAdded(false)
    const name = String(
      new FormData(event.currentTarget).get('name') ?? '',
    ).trim()
    setIsBusy(true)
    const result = await authClient.passkey
      .addPasskey({ name: name || undefined })
      .finally(() => setIsBusy(false))
    if (result.error) {
      setMessage(
        result.error.status === 403
          ? 'Sign out and in again first: adding a passkey needs a sign-in from the last 10 minutes.'
          : 'The passkey was not added. Try again.',
      )
      return
    }
    setMessage('Passkey added.')
    setIsAdded(true)
    await load()
  }

  return (
    <Card as="article" title="Passkeys">
      <Text>
        The quickest way in. A passkey is tied to this web address; a new domain
        needs a new passkey.
      </Text>
      {passkeys === null ? (
        <LoadingText />
      ) : passkeys.length === 0 ? (
        <EmptyState title="None yet" titleLevel={3}>
          Add one on this device below.
        </EmptyState>
      ) : (
        <ul className="ui-list">
          {passkeys.map((key) => (
            <li key={key.id}>{key.name || 'Passkey'}</li>
          ))}
        </ul>
      )}
      <form className="ui-stack ui-gap-md" onSubmit={add}>
        <TextField
          label="Name for this device"
          name="name"
          defaultValue="Owner phone"
          maxLength={40}
        />
        <div>
          <Button type="submit" variant="primary" isLoading={isBusy}>
            Add a passkey on this device
          </Button>
        </div>
      </form>
      <div role="status">
        {message ? (
          <Notice tone={isAdded ? 'success' : 'danger'} announce="none">
            {message}
          </Notice>
        ) : null}
      </div>
    </Card>
  )
}
