import { useState } from 'react'
import { changePortalConfirmationFn } from '#/server/admin/esti'
import type { EstiReviewItem } from '#/server/admin/esti-work'
import {
  Button,
  Cluster,
  Dialog,
  Heading,
  Notice,
  Stack,
  Text,
  buttonClassName,
  formatDay,
  formatSofiaDateTime,
} from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

function guests(count: number) {
  return count === 1 ? '1 guest' : `${count} guests`
}

function heading(item: EstiReviewItem) {
  const day = (date: string) => formatDay(date, 'en', { withYear: true })
  return `${item.apartmentCode ?? 'Unassigned'} · Stay ${item.shortId} · ${day(item.arrivalOn)} to ${day(item.departureOn)}`
}

function explanation(item: EstiReviewItem) {
  if (item.confirmedAt) {
    const when = formatSofiaDateTime(new Date(item.confirmedAt), 'en')
    return `You confirmed on ${when} that you registered ${guests(item.booked)} directly in the ЕСТИ portal. No CSV is needed.`
  }
  if (!item.confirmed) {
    return `${guests(item.booked)} booked. No guest details are confirmed in the app, so there’s nothing to export for this stay.`
  }
  return `${item.confirmed} of ${item.booked} guests confirmed in the app. Details are missing for ${guests(item.missing)}. Only confirmed guests can appear in the export.`
}

function PortalAction({ item }: { readonly item: EstiReviewItem }) {
  const [asking, setAsking] = useState(false)
  const { isBusy, line, run } = useAdminAction({ refresh: true })
  const undo = item.confirmedAt !== null
  const change = () => {
    setAsking(false)
    void run(async () => {
      const result = await changePortalConfirmationFn({
        data: {
          stayId: item.stayId,
          revision: item.revision,
          action: undo ? 'undo' : 'confirm',
        },
      })
      if (!result.ok)
        return {
          tone: 'danger',
          text:
            result.reason === 'busy'
              ? 'The register is busy. Try again in a moment.'
              : 'This stay has changed. Reload the page and check the latest details.',
        }
      return {
        tone: 'success',
        text: undo ? 'Confirmation undone.' : 'Registration confirmed.',
      }
    })
  }
  return (
    <>
      <Button
        size="sm"
        variant={undo ? 'quiet' : 'secondary'}
        isLoading={isBusy}
        onClick={() => setAsking(true)}
      >
        {undo ? 'Undo confirmation' : 'Already registered in ЕСТИ'}
      </Button>
      <ActionStatus line={line} />
      <Dialog
        isOpen={asking}
        onClose={() => setAsking(false)}
        title={
          undo
            ? 'Undo this confirmation?'
            : 'Did you register everyone in ЕСТИ?'
        }
        description={
          undo
            ? 'This lets you enter guests here again. If the reminder is still due, it will return on the next check. Nothing changes in the ЕСТИ portal.'
            : `Confirm only if you already registered ${guests(item.booked)} directly in the ЕСТИ portal. This clears the reminder in the app. It sends nothing to ЕСТИ.`
        }
        actions={
          <>
            <Button variant="quiet" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={change}>
              {undo ? 'Undo confirmation' : 'Confirm registration'}
            </Button>
          </>
        }
      >
        <Text>{heading(item)}</Text>
      </Dialog>
    </>
  )
}

export function EstiStayReview({
  item,
  onStay = false,
}: {
  readonly item: EstiReviewItem
  readonly onStay?: boolean
}) {
  return (
    <Notice
      tone={item.confirmedAt ? 'success' : 'warning'}
      title={heading(item)}
      announce="none"
    >
      <Stack gap="sm">
        <Text>{explanation(item)}</Text>
        <Cluster gap="xs">
          {onStay ? null : (
            <a
              className={buttonClassName({
                variant: item.confirmedAt ? 'secondary' : 'primary',
                size: 'sm',
              })}
              href={`/admin/stays/${item.stayId}#stay-guests`}
            >
              {item.confirmedAt ? 'Open stay' : 'Review guests'}
            </a>
          )}
          {item.canConfirm || item.confirmedAt ? (
            <PortalAction key={item.revision} item={item} />
          ) : null}
        </Cluster>
      </Stack>
    </Notice>
  )
}

export function EstiStayReviews({
  items,
  confirmed = false,
}: {
  readonly items: readonly EstiReviewItem[]
  readonly confirmed?: boolean
}) {
  if (!items.length) return null
  const id = confirmed ? 'esti-portal-history' : 'esti-missing'
  return (
    <Stack as="section" gap="sm" labelledBy={id}>
      <Heading level={2} id={id}>
        {confirmed ? 'Registered directly in ЕСТИ' : 'Missing guest details'}
      </Heading>
      {items.map((item) => (
        <EstiStayReview key={item.stayId} item={item} />
      ))}
    </Stack>
  )
}
