import { useState } from 'react'
import { validWifiNetwork, validWifiPassword } from '#/shared/guest-wifi'
import type { WifiDetails, WifiQrImage } from '#/shared/wifi-qr'
import {
  previewApartmentWifiFn,
  saveApartmentWifiFn,
} from '#/server/admin/apartments'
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
import { failureLine } from '../-shared/action-line'
import type { ActionLine } from '../-shared/action-line'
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

function useWifiPreview(apartment: ApartmentWifiView) {
  const [wifi, setWifi] = useState<WifiDetails | WifiQrImage | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<ActionLine | null>(null)

  const open = async (draft: WifiDetails | null) => {
    setError(null)
    if (draft) {
      setWifi(draft)
      return
    }
    setLoading(true)
    try {
      const saved = await previewApartmentWifiFn({
        data: { apartmentId: apartment.id },
      })
      if (saved && saved.network === apartment.network) setWifi(saved)
      else
        setError({
          tone: 'danger',
          text: `The saved Wi-Fi for ${apartment.code} has changed or is unavailable. Reload the page to check it.`,
        })
    } catch (cause) {
      setError(failureLine(cause))
    } finally {
      setLoading(false)
    }
  }
  return {
    wifi,
    loading,
    error,
    open,
    close: () => setWifi(null),
    clear: () => setError(null),
  }
}

function WifiForm({
  apartment: loaded,
}: {
  readonly apartment: ApartmentWifiView
}) {
  // The save can finish before React commits the router's refreshed settings. Use the
  // acknowledged network name during that gap. The next loader snapshot takes precedence.
  const [saved, setSaved] = useState<{
    readonly before: ApartmentWifiView
    readonly network: string | null
  } | null>(null)
  const apartment =
    saved?.before === loaded
      ? { ...loaded, network: saved.network, unreadable: false }
      : loaded
  const { code, unreadable } = apartment
  const { line, run, clear, busy } = useAdminAction({ refresh: true })
  const preview = useWifiPreview(apartment)
  const isBusy = busy !== null || preview.loading
  const [draft, setDraft] = useState<string | null>(null)
  const network = draft ?? apartment.network ?? ''
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [removing, setRemoving] = useState(false)
  const stored = apartment.network !== null
  const networkOk = validWifiNetwork(network)
  const passwordOk = validWifiPassword(password)
  const previewSaved = network === apartment.network && password === ''
  const draftWifi = networkOk && passwordOk ? { network, password } : null
  const save = (remove: boolean) => {
    if (isBusy || (!remove && !draftWifi)) return
    setRemoving(false)
    preview.clear()
    void run(remove ? 'remove' : 'save', async () => {
      const outcome = await saveApartmentWifiFn({
        data: {
          apartmentId: apartment.id,
          wifi: remove ? null : draftWifi,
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
      setSaved({ before: loaded, network: remove ? null : network })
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
      onChange={() => {
        clear()
        preview.clear()
      }}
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
        hint={
          stored && network !== apartment.network && !password
            ? 'Enter the password for the new network to preview or save it.'
            : undefined
        }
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
          network === apartment.network
            ? 'Enter to replace the saved password'
            : 'Enter the guest password'
        }
        required={!previewSaved}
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
          variant={previewSaved ? 'secondary' : 'primary'}
          isLoading={busy === 'save'}
          disabled={
            busy === 'remove' ||
            preview.loading ||
            previewSaved ||
            (!!network && !networkOk) ||
            (!!password && !passwordOk)
          }
        >
          Save Wi-Fi for {code}
        </Button>
        <Button
          icon="qr"
          variant={previewSaved ? 'primary' : 'secondary'}
          isLoading={preview.loading}
          disabled={busy !== null || (!previewSaved && !draftWifi)}
          onClick={() => void preview.open(draftWifi)}
        >
          Preview QR
        </Button>
        {stored || unreadable ? (
          <Button
            variant="quiet"
            isLoading={busy === 'remove'}
            disabled={busy === 'save' || preview.loading}
            onClick={() => setRemoving(true)}
          >
            Remove Wi-Fi
          </Button>
        ) : null}
      </Cluster>
      <ActionStatus line={preview.error ?? line} />
      <WifiQrDialog wifi={preview.wifi} onClose={preview.close} />
      <RemoveWifi
        code={code}
        isOpen={removing}
        close={() => setRemoving(false)}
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
            admin password. Preview QR works before and after saving. Leave the
            password blank to preview the saved network.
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
