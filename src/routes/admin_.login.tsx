// Owner sign-in (P0.4 check 5): a passkey first; otherwise email and password, then a code from the
// authenticator app or a recovery code. Outside the admin layout, so it needs no session.
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { authClient } from '#/platform/auth/client'
import { OwnerBrand } from './admin/-shared/OwnerBrand'
import { ownerReturnPath } from '#/shared/owner-links'
import {
  Button,
  Card,
  Heading,
  Notice,
  PageShell,
  Stack,
  TextField,
} from '#/ui'

export const Route = createFileRoute('/admin_/login')({
  // The router merges validated keys into the original search. Explicitly clear any invalid value.
  validateSearch: (search: Record<string, unknown>): { next?: string } => ({
    next: ownerReturnPath(search.next),
  }),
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
  const next = ownerReturnPath(Route.useSearch().next)
  const [step, setStep] = useState<Step>('credentials')
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  const enterAdmin = async () => {
    await router.invalidate()
    const wifi =
      next === '/admin/settings' && window.location.hash === '#guest-wifi'
    await router.navigate({
      to: next ?? '/admin',
      replace: true,
      hash: wifi ? 'guest-wifi' : '',
    })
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
    <PageShell variant="admin" brand={<OwnerBrand />} brandNote="Owner">
      <Stack gap="lg" isNarrow>
        <Heading level={1} kicker="Owner only">
          Sign in
        </Heading>
        <Card>
          {step === 'credentials' ? (
            <>
              <Button
                icon="key"
                variant="primary"
                size="lg"
                onClick={signInWithPasskey}
                disabled={isBusy}
              >
                Sign in with a passkey
              </Button>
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
        </Card>
        <div role="alert">
          {error ? (
            <Notice tone="danger" announce="none">
              {error}
            </Notice>
          ) : null}
        </div>
      </Stack>
    </PageShell>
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
    <form className="ui-stack ui-gap-md" onSubmit={submit}>
      <p className="ui-divider">or with your password</p>
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="username"
        required
      />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <div>
        <Button type="submit" disabled={isBusy}>
          Continue
        </Button>
      </div>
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
    <form className="ui-stack ui-gap-md" onSubmit={submit}>
      <TextField
        key={useRecoveryCode ? 'recovery' : 'totp'}
        label={
          useRecoveryCode ? 'Recovery code' : 'Code from your authenticator app'
        }
        name="code"
        width="code"
        autoComplete="one-time-code"
        inputMode={useRecoveryCode ? 'text' : 'numeric'}
        pattern={useRecoveryCode ? undefined : '[0-9]{6}'}
        required
        // This form replaces the password form after the owner's own submit (or their switch to a recovery code), so
        // focus follows them to the one field they must fill next.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
      <div className="ui-cluster ui-gap-xs ui-cluster--align-center">
        <Button type="submit" variant="primary" disabled={isBusy}>
          Sign in
        </Button>
        <Button
          variant="quiet"
          onClick={() => setUseRecoveryCode((value) => !value)}
        >
          {useRecoveryCode
            ? 'Use the authenticator app'
            : 'Use a recovery code'}
        </Button>
      </div>
    </form>
  )
}
