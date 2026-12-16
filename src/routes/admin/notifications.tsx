import { createFileRoute, useLoaderData } from '@tanstack/react-router'
import { PUSH_CHOICES } from '#/modules/owner-push'
import type { PushChoice } from '#/modules/owner-push'
import {
  Button,
  Card,
  Cluster,
  Heading,
  Icon,
  Notice,
  Stack,
  Text,
  formatSofiaDateTime,
} from '#/ui'
import { usePhone, thisDevice } from './-shared/use-phone'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/notifications')({
  head: () => ({ meta: [{ title: 'Notifications · Expo Host' }] }),
  component: Notifications,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})
type Controller = ReturnType<typeof usePhone>
const choices: Record<PushChoice, readonly [string, string]> = {
  all: [
    'Alerts and guest activity',
    'All alerts, first link opens and completed guest check-ins.',
  ],
  alerts: [
    'All owner alerts',
    'Guest reports, missing check-ins, ЕСТИ and other reminders.',
  ],
  urgent: [
    'Urgent only',
    'Includes guest reports and skips routine reminders.',
  ],
  reports: [
    'Guest reports only',
    'Only problems reported through the guest app.',
  ],
}

function Install() {
  return (
    <section className="phone-install" aria-labelledby="install-title">
      <div className="phone-install__title">
        <img src="/icons/owner-192.png" alt="" width="58" height="58" />
        <div>
          <small>Expo Host</small>
          <h2 id="install-title">Add to your iPhone</h2>
        </div>
      </div>
      <ol>
        <li>
          In Safari, open <a href="/admin">Stays</a> and tap{' '}
          <strong>Share</strong>. You may find it under <strong>More</strong>.
        </li>
        <li>
          Choose <strong>Add to Home Screen</strong>. Leave{' '}
          <strong>Open as Web App</strong> on if shown, then tap{' '}
          <strong>Add</strong>.
        </li>
        <li>
          Open <strong>Expo Host</strong> from your Home Screen, sign in and go
          to <strong>More → Notifications</strong>.
        </li>
        <li>
          Tap <strong>Turn on notifications</strong> and choose{' '}
          <strong>Allow</strong>.
        </li>
      </ol>
      <p>Home Screen notifications require iOS 16.4 or later.</p>
    </section>
  )
}

function Choices({ control }: { readonly control: Controller }) {
  const { phone, busy, choice, choose, run } = control
  if (!phone) return null
  const current = thisDevice(phone)
  if (phone.support === 'install') return <Install />
  const enabled = current && phone.support === 'ready'
  return (
    <Card as="section" title="This device" titleLevel={2}>
      <Stack gap="md">
        {phone.support === 'blocked' ? (
          <Notice tone="warning" title="Permission is off" announce="none">
            In your device settings, allow notifications for Expo Host and
            reopen the app. In a desktop browser, check the website permissions.
          </Notice>
        ) : null}
        {phone.support === 'temporary' ? (
          <Notice
            tone="warning"
            title="This browser didn’t respond"
            announce="none"
          >
            Reload to check this device. You can still remove a device below.
          </Notice>
        ) : null}
        {phone.support === 'unsupported' ? (
          <Notice
            tone="warning"
            title="Unsupported notification service"
            announce="none"
          >
            This browser uses a service Expo Host can’t reach. Use Safari on
            iPhone or try another browser.
          </Notice>
        ) : null}
        {phone.support === 'unavailable' ? (
          <Notice tone="info" announce="none">
            This browser doesn’t support notifications. Use an up-to-date
            browser or install Expo Host from Safari.
          </Notice>
        ) : null}
        {phone.support === 'ready' ? (
          <>
            <fieldset className="push-options" disabled={busy !== null}>
              <legend>Notify me about</legend>
              {PUSH_CHOICES.map((value) => (
                <label
                  key={value}
                  htmlFor={`push-${value}`}
                  aria-label={choices[value][0]}
                >
                  <input
                    id={`push-${value}`}
                    type="radio"
                    name="push-scope"
                    checked={choice === value}
                    onChange={() => choose(value)}
                    value={value}
                  />
                  <span>
                    <strong>{choices[value][0]}</strong>
                    <small>{choices[value][1]}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <Cluster gap="sm">
              {!enabled || current.preference !== choice ? (
                <Button
                  icon="bell"
                  variant="primary"
                  isLoading={busy === 'save'}
                  disabled={busy !== null && busy !== 'save'}
                  onClick={() => void run('save')}
                >
                  {enabled ? 'Save preference' : 'Turn on notifications'}
                </Button>
              ) : null}
              {enabled ? (
                <Button
                  variant={
                    current.preference === choice ? 'primary' : 'secondary'
                  }
                  isLoading={busy === 'test'}
                  disabled={busy !== null && busy !== 'test'}
                  onClick={() => void run('test')}
                >
                  Send test to this device
                </Button>
              ) : null}
            </Cluster>
          </>
        ) : null}
        {current ? (
          <div>
            <Button
              size="sm"
              variant="quiet"
              isLoading={busy === current.id}
              disabled={busy !== null && busy !== current.id}
              onClick={() => void run(current.id)}
            >
              Turn off on this device
            </Button>
          </div>
        ) : null}
        {current?.lastFailedAt ? (
          <Notice tone="warning" announce="none">
            The last push failed. Try sending a test.
          </Notice>
        ) : null}
        <Text size="sm" tone="soft">
          Your lock screen shows the alert type and count. Guest details and
          access codes stay private. The app badge counts open alerts.
        </Text>
      </Stack>
    </Card>
  )
}

function OtherDevices({ control }: { readonly control: Controller }) {
  const { phone, run, busy } = control
  if (!phone) return null
  const others = phone.setup.devices.filter(
    (d) => d.id !== phone.setup.currentId,
  )
  if (!others.length) return null
  return (
    <Card as="section" title="Other devices" titleLevel={2}>
      <ul className="other-devices">
        {others.map((d) => (
          <li key={d.id}>
            <span>
              <strong>
                {d.platform} · {choices[d.preference][0]}
              </strong>
              <small>
                Added {formatSofiaDateTime(new Date(d.addedAt), 'en')}
              </small>
            </span>
            <Button
              variant="secondary"
              size="sm"
              isLoading={busy === d.id}
              disabled={busy !== null && busy !== d.id}
              onClick={() => void run(d.id)}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}
function Notifications() {
  const { secondFactorOff } = Route.useRouteContext()
  const layout = useLoaderData({ from: '/admin' })
  if (layout?.hasOwnerPush) return <DeviceSettings />
  return (
    <Stack gap="lg">
      <Heading level={1} kicker="Expo Host">
        Notifications
      </Heading>
      <Notice tone="warning" title="Phone notifications are paused">
        {secondFactorOff
          ? 'Restore two-step sign-in on this test server before managing notifications.'
          : 'Use the hosted HTTPS admin site to set up notifications. Phone delivery is unavailable on localhost.'}
      </Notice>
    </Stack>
  )
}

function DeviceSettings() {
  const control = usePhone()
  const { phone, line } = control
  const on = !!(phone?.setup.currentId && phone.support === 'ready')
  return (
    <Stack gap="lg">
      <header className="owner-page-title">
        <Heading level={1} kicker="Expo Host">
          Notifications
        </Heading>
        {phone ? (
          <span className="device-indicator" data-on={on}>
            <Icon name={on ? 'check' : 'bell'} />
            {control.busy
              ? 'Checking device…'
              : phone.support === 'temporary'
                ? 'Status unknown'
                : on
                  ? 'On for this device'
                  : 'Off on this device'}
          </span>
        ) : null}
      </header>
      <div className="push-layout">
        <Stack gap="md">
          {!phone && !line ? <Text>Checking this device…</Text> : null}
          <Choices control={control} />
          {line ? <Notice tone={line.tone}>{line.message}</Notice> : null}
          {line?.tone === 'danger' ? (
            <div>
              <Button
                variant="secondary"
                onClick={() => window.location.reload()}
              >
                Reload
              </Button>
            </div>
          ) : null}
          <OtherDevices control={control} />
        </Stack>
        <Stack gap="md">
          {phone && !phone.installed && phone.support !== 'install' ? (
            <Install />
          ) : null}
          <div className="push-aside">
            <Heading level={2} size="md">
              Where alerts go
            </Heading>
            <Text>
              Tap a notification to see the details. Guest activity covers the
              first time a link opens and the completed form. An incomplete
              check-in on arrival day is urgent.
            </Text>
            <Text size="sm" tone="soft">
              Signing out keeps notifications on. Turn them off here before
              sharing a device. Telegram and email continue as configured.
            </Text>
          </div>
        </Stack>
      </div>
    </Stack>
  )
}
