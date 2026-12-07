// Owner security: the authenticator app's state (on from the owner set-up, see create-owner.ts) and passkeys.
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import type { SubmitEvent } from 'react'
import { authClient } from '#/platform/auth/client'

export const Route = createFileRoute('/admin/security')({
  head: () => ({ meta: [{ title: 'Security · admin' }] }),
  component: Security,
})

function Security() {
  const { secondFactorReady } = Route.useRouteContext()
  return (
    <section aria-labelledby="security-heading" className="stack-lg">
      <h1 id="security-heading">Security</h1>
      <AuthenticatorSection isReady={secondFactorReady} />
      <PasskeySection />
    </section>
  )
}

function AuthenticatorSection({ isReady }: { isReady: boolean }) {
  return (
    <article className="panel">
      <h2>Authenticator app</h2>
      {isReady ? (
        <p>
          On. Signing in with the password asks for a code from the app, or a
          recovery code. It was set up with the owner account and stays on.
        </p>
      ) : (
        <p className="form-error">
          Off for this account, so the admin stays closed. The owner account has
          to be created again.
        </p>
      )}
    </article>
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
    const name = String(
      new FormData(event.currentTarget).get('name') ?? '',
    ).trim()
    const result = await authClient.passkey.addPasskey({
      name: name || undefined,
    })
    if (result.error) {
      setMessage(
        result.error.status === 403
          ? 'Sign out and in again first: adding a passkey needs a sign-in from the last 10 minutes.'
          : 'The passkey was not added. Try again.',
      )
      return
    }
    setMessage('Passkey added.')
    await load()
  }

  return (
    <article className="panel">
      <h2>Passkeys</h2>
      <p>
        The quickest way in. A passkey is tied to this web address; a new domain
        needs a new passkey.
      </p>
      {passkeys === null ? (
        <p>Loading…</p>
      ) : passkeys.length === 0 ? (
        <p>None yet.</p>
      ) : (
        <ul>
          {passkeys.map((key) => (
            <li key={key.id}>{key.name || 'Passkey'}</li>
          ))}
        </ul>
      )}
      <form className="stack" onSubmit={add}>
        <label>
          Name for this device
          <input name="name" defaultValue="Owner phone" maxLength={40} />
        </label>
        <button type="submit">Add a passkey on this device</button>
      </form>
      <p className="form-error" role="status">
        {message}
      </p>
    </article>
  )
}
