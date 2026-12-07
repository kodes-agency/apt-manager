// Owner sign-in (P0.4 check 5): a passkey first; otherwise email and password, then a code from the
// authenticator app or a recovery code. Outside the admin layout, so it needs no session.
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { authClient } from '#/platform/auth/client'

export const Route = createFileRoute('/admin_/login')({
  head: () => ({
    meta: [
      { title: 'Sign in · admin' },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: SignIn,
})

type Step = 'credentials' | 'second_factor'

function SignIn() {
  const router = useRouter()
  const [step, setStep] = useState<Step>('credentials')
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  const enterAdmin = async () => {
    await router.invalidate()
    await router.navigate({ to: '/admin' })
  }

  const run = async (action: () => Promise<void>) => {
    setIsBusy(true)
    setError(null)
    try {
      await action()
    } catch {
      setError('Something went wrong. Check the connection and try again.')
    } finally {
      setIsBusy(false)
    }
  }

  const signInWithPasskey = () =>
    run(async () => {
      const result = await authClient.signIn.passkey()
      if (result.error) {
        setError('The passkey did not work. Try again, or use the password.')
        return
      }
      await enterAdmin()
    })

  const signInWithPassword = (form: FormData) =>
    run(async () => {
      const result = await authClient.signIn.email({
        email: String(form.get('email') ?? ''),
        password: String(form.get('password') ?? ''),
      })
      if (result.error) {
        setError(
          result.error.status === 429
            ? 'Too many tries. Wait a minute and try again.'
            : 'Email or password is wrong.',
        )
        return
      }
      if ('twoFactorRedirect' in result.data && result.data.twoFactorRedirect) {
        setStep('second_factor')
        return
      }
      await enterAdmin()
    })

  return (
    <main className="sign-in">
      <h1>Sign in</h1>
      {step === 'credentials' ? (
        <>
          <button
            type="button"
            className="primary"
            onClick={signInWithPasskey}
            disabled={isBusy}
          >
            Sign in with a passkey
          </button>
          <PasswordForm onSubmit={signInWithPassword} isBusy={isBusy} />
        </>
      ) : (
        <SecondFactorForm
          run={run}
          onDone={enterAdmin}
          setError={setError}
          isBusy={isBusy}
        />
      )}
      <p className="form-error" role="alert">
        {error}
      </p>
    </main>
  )
}

interface PasswordFormProps {
  onSubmit: (form: FormData) => void
  isBusy: boolean
}

function PasswordForm({ onSubmit, isBusy }: PasswordFormProps) {
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSubmit(new FormData(event.currentTarget))
  }
  return (
    <form className="stack" onSubmit={submit}>
      <p className="divider">or with your password</p>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </label>
      <button type="submit" disabled={isBusy}>
        Continue
      </button>
    </form>
  )
}

interface SecondFactorFormProps {
  run: (action: () => Promise<void>) => Promise<void>
  onDone: () => Promise<void>
  setError: (message: string | null) => void
  isBusy: boolean
}

function SecondFactorForm({
  run,
  onDone,
  setError,
  isBusy,
}: SecondFactorFormProps) {
  const [useRecoveryCode, setUseRecoveryCode] = useState(false)

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const code = String(
      new FormData(event.currentTarget).get('code') ?? '',
    ).trim()
    void run(async () => {
      const result = useRecoveryCode
        ? await authClient.twoFactor.verifyBackupCode({ code })
        : await authClient.twoFactor.verifyTotp({ code })
      if (result.error) {
        setError(
          useRecoveryCode
            ? 'That recovery code did not work.'
            : 'That code did not work. Wait for the next one and try again.',
        )
        return
      }
      await onDone()
    })
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        {useRecoveryCode ? 'Recovery code' : 'Code from your authenticator app'}
        <input
          key={useRecoveryCode ? 'recovery' : 'totp'}
          name="code"
          autoComplete="one-time-code"
          inputMode={useRecoveryCode ? 'text' : 'numeric'}
          pattern={useRecoveryCode ? undefined : '[0-9]{6}'}
          required
          autoFocus
        />
      </label>
      <button type="submit" className="primary" disabled={isBusy}>
        Sign in
      </button>
      <button
        type="button"
        className="link-button"
        onClick={() => setUseRecoveryCode((value) => !value)}
      >
        {useRecoveryCode ? 'Use the authenticator app' : 'Use a recovery code'}
      </button>
    </form>
  )
}
