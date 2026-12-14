// "Send a test alert" (go-live gate 6): one fixed message, with no guest data, through each alert channel this
// deployment has set up. The result shows per channel: sent, failed (in plain words) or not set up. One test per
// 30 seconds.
import { useState } from 'react'
import { sendTestAlertFn } from '#/server/admin/test-alert'
import type {
  TestAlertChannelView,
  TestAlertView,
} from '#/server/admin/test-alert-work'
import { Button, Card, FactList, Text } from '#/ui'
import type { ActionLine } from '../-shared/action-line'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

const OUTCOME_WORDS: Readonly<Record<TestAlertChannelView['outcome'], string>> =
  {
    sent: 'Sent',
    failed: 'Failed',
    not_set_up: 'Not set up',
  }

function summaryOf(view: TestAlertView): ActionLine {
  if (view.kind === 'too_soon') {
    return {
      tone: 'danger',
      text: `A test was sent moments ago. Try again in ${view.waitSeconds} s.`,
    }
  }
  const outcomes = view.channels.map((c) => c.outcome)
  if (outcomes.includes('failed'))
    return { tone: 'danger', text: 'A channel failed. See below.' }
  if (!outcomes.includes('sent'))
    return {
      tone: 'danger',
      text: 'No alert channel is set up, so nothing was sent.',
    }
  return {
    tone: 'success',
    text: 'Sent. Check that it arrived on each channel marked sent.',
  }
}

/** "Sent", "Not set up", or "Failed: " and why, in plain words. */
function channelLine(channel: TestAlertChannelView): string {
  const word = OUTCOME_WORDS[channel.outcome]
  return channel.reason === null ? word : `${word}: ${channel.reason}`
}

export function TestAlertPanel() {
  const { isBusy, line, run } = useAdminAction()
  const [channels, setChannels] = useState<
    readonly TestAlertChannelView[] | null
  >(null)
  const send = () =>
    run(async () => {
      const view = await sendTestAlertFn()
      if (view.kind === 'done') setChannels(view.channels)
      return summaryOf(view)
    })
  return (
    <Card as="section" title="Test the alert channels" titleLevel={2}>
      <div className="ui-stack ui-gap-md">
        <Text tone="soft">
          Sends one short test message, with no guest data, through Telegram and
          email. Do this before going live, and after changing a bot token or
          address.
        </Text>
        <div>
          <Button
            variant="secondary"
            icon="flag"
            isLoading={isBusy}
            onClick={send}
          >
            Send a test alert
          </Button>
        </div>
        <ActionStatus line={line} />
        {channels === null ? null : (
          <FactList
            layout="stacked"
            facts={channels.map((c) => ({
              key: c.channel,
              term: c.label,
              value: channelLine(c),
            }))}
          />
        )}
      </div>
    </Card>
  )
}
