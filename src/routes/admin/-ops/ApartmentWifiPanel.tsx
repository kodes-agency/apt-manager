import { useState } from 'react'
import { validWifiNetwork, validWifiPassword } from '#/shared/guest-wifi'
import { saveApartmentWifiFn } from '#/server/admin/apartments'
import type { ApartmentWifiView } from '#/server/admin/apartments-work'
import {
  Button,
  Card,
  CheckboxField,
  Cluster,
  Dialog,
  Heading,
  Stack,
  Text,
  TextField,
} from '#/ui'
import { WifiQrDialog } from '../../-wifi/WifiQrDialog'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

function RemoveWifi({
  code,
  isOpen,
  close,
  remove,
}: {
  readonly code: string
  readonly isOpen: boolean
  readonly close: () => void
  readonly remove: () => void
}) {
  return (
    <Dialog
      isOpen={isOpen}
      onClose={close}
      title={`Remove Wi-Fi for ${code}?`}
      tone="danger"
      description="Guests will no longer see Wi-Fi when they refresh. This does not change the router password or erase saved copies."
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="danger" onClick={remove}>
            Remove details
          </Button>
        </>
      }
    />
  )
}

function WifiStatus({ apartment }: { readonly apartment: ApartmentWifiView }) {
  const { code, unreadable, network } = apartment
  return (
    <>
      <Cluster justify="between">
        <Heading level={3} size="sm">
          Apartment {code}
        </Heading>
        <Text size="sm" tone="soft">
          {unreadable
            ? 'Needs attention'
            : network !== null
              ? 'Saved'
              : 'Not set up'}
        </Text>
      </Cluster>
      {unreadable ? (
        <Text>
          We could not read the saved Wi-Fi details. Enter them again or remove
          them.
        </Text>
      ) : null}
    </>
  )
}

function WifiForm({ apartment }: { readonly apartment: ApartmentWifiView }) {
  const { code, unreadable } = apartment
  const { isBusy, line, run, clear, busy } = useAdminAction({ refresh: true })
  const [draft, setDraft] = useState<string | null>(null)
  const network = draft ?? apartment.network ?? ''
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [dialog, setDialog] = useState<'remove' | 'preview' | null>(null)
  const stored = apartment.network !== null
  const networkOk = validWifiNetwork(network)
  const passwordOk = validWifiPassword(password)
  const close = () => setDialog(null)
  const save = (remove: boolean) => {
    if (isBusy || (!remove && !(networkOk && passwordOk))) return
    close()
    void run(remove ? 'remove' : 'save', async () => {
      const outcome = await saveApartmentWifiFn({
        data: {
          apartmentId: apartment.id,
          wifi: remove ? null : { network, password },
        },
      })
      if (!outcome.ok)
        return {
          tone: 'danger',
          text:
            outcome.kind === 'not_found'
              ? 'This apartment is no longer available.'
              : 'Check both fields. The network name can be up to 32 bytes and the password up to 128 characters. Use one line for each.',
        }
      setPassword('')
      setVisible(false)
      setDraft(null)
      return {
        tone: 'success',
        text: remove
          ? `Removed Wi-Fi for ${code}.`
          : `Saved Wi-Fi for ${code}.`,
      }
    })
  }
  return (
    <form
      className="ui-stack ui-gap-sm ops-wifi"
      aria-label={`Guest Wi-Fi for ${code}`}
      method="post"
      onChange={clear}
      onSubmit={(event) => {
        event.preventDefault()
        save(false)
      }}
    >
      <WifiStatus apartment={apartment} />
      <TextField
        label="Network name"
        name="network"
        error={
          network && !networkOk
            ? 'Use a network name of up to 32 bytes (32 plain English letters or 16 Cyrillic letters).'
            : undefined
        }
        value={network}
        onChange={(event) => setDraft(event.currentTarget.value)}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        autoComplete="off"
        disabled={isBusy}
        required
      />
      <TextField
        label="Wi-Fi password"
        name="wifiPassword"
        error={
          password && !passwordOk
            ? 'Use a password of up to 128 characters on one line.'
            : undefined
        }
        value={password}
        type={visible ? 'text' : 'password'}
        onChange={(event) => setPassword(event.currentTarget.value)}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        autoComplete="new-password"
        disabled={isBusy}
        placeholder={
          stored
            ? 'Enter to replace the saved password'
            : 'Enter the guest password'
        }
        required
      />
      <CheckboxField
        label="Show entered password"
        checked={visible}
        disabled={isBusy}
        onChange={(event) => setVisible(event.currentTarget.checked)}
      />
      <Cluster gap="xs">
        <Button
          type="submit"
          variant="primary"
          isLoading={busy === 'save'}
          disabled={
            busy === 'remove' ||
            (!!network && !networkOk) ||
            (!!password && !passwordOk)
          }
        >
          Save Wi-Fi for {code}
        </Button>
        <Button
          icon="qr"
          disabled={isBusy || !networkOk || !passwordOk}
          onClick={() => setDialog('preview')}
        >
          Preview QR
        </Button>
        {stored || unreadable ? (
          <Button
            variant="quiet"
            isLoading={busy === 'remove'}
            disabled={busy === 'save'}
            onClick={() => setDialog('remove')}
          >
            Remove Wi-Fi
          </Button>
        ) : null}
      </Cluster>
      <ActionStatus line={line} />
      <WifiQrDialog
        wifi={{ network, password }}
        isOpen={dialog === 'preview'}
        onClose={close}
      />
      <RemoveWifi
        code={code}
        isOpen={dialog === 'remove'}
        close={close}
        remove={() => save(true)}
      />
    </form>
  )
}

export function ApartmentWifiPanel({
  apartments,
}: {
  readonly apartments: readonly ApartmentWifiView[]
}) {
  return (
    <div id="guest-wifi">
      <Card as="section" title="Guest Wi-Fi" titleLevel={2}>
        <Stack gap="md">
          <Text tone="soft">
            After check-in, guests see their apartment’s network on Home until
            check-out. Use the guest network and password, never the router
            admin password. Preview the QR code to test it before you save.
          </Text>
          <div className="ops-grid-2">
            {apartments.map((apartment) => (
              <WifiForm key={apartment.id} apartment={apartment} />
            ))}
          </div>
        </Stack>
      </Card>
    </div>
  )
}
