// One guest problem report for the owner (product spec 3.7 "Problem reports"): category, apartment, stay and dates,
// when it came, its status, and two actions. "Read the message" fetches the guest's text (audited as
// problem_report_viewed on every opening); "Resolve" closes the report and its alert, with an optional note.
import { Link, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { readProblemTextFn, resolveProblemFn } from '#/server/admin/problems'
import type {
  AdminProblemItem,
  ProblemTextAnswer,
} from '#/server/admin/problems-work'
import {
  Button,
  Cluster,
  Stack,
  StatusPill,
  Text,
  TextAreaField,
  formatSofiaDateTime,
} from '#/ui'
import { stayDates } from '../-stay/status-words'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

const CATEGORY_WORDS: Readonly<Record<AdminProblemItem['category'], string>> = {
  door_access: 'Door or access',
  heating_cooling: 'Heating or cooling',
  water: 'Water',
  electricity: 'Electricity',
  wifi: 'Wi-Fi',
  appliance: 'Appliance',
  cleanliness: 'Cleanliness',
  other: 'Something else',
}

/** The owner's note may be this long (the server checks it too). */
const NOTE_MAX = 1000

function whenLine(problem: AdminProblemItem): string {
  const came = formatSofiaDateTime(new Date(problem.createdAt), 'en')
  return problem.resolvedAt === null
    ? `Reported ${came}.`
    : `Reported ${came}. Resolved ${formatSofiaDateTime(new Date(problem.resolvedAt), 'en')}.`
}

export function ProblemCard({
  problem,
  titleLevel,
  today,
  showStay = true,
}: {
  readonly problem: AdminProblemItem
  readonly titleLevel: 2 | 3
  /** Sofia today, so the stay's dates carry a year only when it differs. */
  readonly today: string
  /** The stay page leaves the stay line out: it is that stay. */
  readonly showStay?: boolean
}) {
  const Title = `h${titleLevel}` as const
  const isOpen = problem.status === 'open'
  return (
    <li
      className="ops-alert problem"
      data-severity={isOpen ? 'urgent' : 'normal'}
    >
      <Cluster gap="xs">
        <StatusPill kind="attention" tone={isOpen ? 'problem' : 'done'}>
          {isOpen ? 'Open' : 'Resolved'}
        </StatusPill>
        <Title className="ops-alert__title">
          {CATEGORY_WORDS[problem.category]} ·{' '}
          {problem.apartmentCode ?? 'No apartment'}
        </Title>
      </Cluster>
      {showStay ? (
        <p className="ops-alert__meta">
          <Link to="/admin/stays/$stayId" params={{ stayId: problem.stayId }}>
            Stay #{problem.shortId}
          </Link>{' '}
          · {stayDates(problem.arrivalOn, problem.departureOn, today)}
        </p>
      ) : null}
      <p className="ops-alert__meta">{whenLine(problem)}</p>
      <ProblemText problem={problem} />
      {isOpen ? <ResolveForm problem={problem} /> : null}
    </li>
  )
}

function ProblemText({ problem }: { readonly problem: AdminProblemItem }) {
  const { isBusy, line, run } = useAdminAction()
  const [text, setText] = useState<ProblemTextAnswer | null>(null)
  if (problem.textPurged && text === null) {
    return (
      <Text size="sm" tone="soft">
        The message was erased (retention or an erasure request).
      </Text>
    )
  }
  const read = () =>
    run(async () => {
      const answer = await readProblemTextFn({
        data: { reportId: problem.id },
      })
      setText(answer)
      return answer.kind === 'ok'
        ? { tone: 'success', text: 'Opened. This reading is in the audit log.' }
        : { tone: 'danger', text: 'This report is not here any more.' }
    })
  if (text?.kind === 'ok') {
    return (
      <Stack gap="xs">
        <blockquote className="problem__message">
          {text.message ?? 'The message was erased.'}
        </blockquote>
        {text.ownerNote === null ? null : (
          <Text size="sm">
            <strong>Your note:</strong> {text.ownerNote}
          </Text>
        )}
      </Stack>
    )
  }
  return (
    <Stack gap="xs">
      <div>
        <Button
          variant="secondary"
          size="sm"
          isLoading={isBusy}
          onClick={() => void read()}
        >
          Read the message
        </Button>
      </div>
      <ActionStatus line={line} />
    </Stack>
  )
}

function ResolveForm({ problem }: { readonly problem: AdminProblemItem }) {
  const router = useRouter()
  const { isBusy, line, run } = useAdminAction()
  const [isOpen, setIsOpen] = useState(false)
  const [note, setNote] = useState('')
  const noteId = `note-${problem.id}`
  const resolve = () =>
    run(async () => {
      const outcome = await resolveProblemFn({
        data: { reportId: problem.id, ownerNote: note },
      })
      if (outcome === 'resolved') {
        await router.invalidate()
        return { tone: 'success', text: 'Resolved. Its alert is closed too.' }
      }
      return outcome === 'invalid'
        ? {
            tone: 'danger',
            text: 'The note is too long (1000 characters at most).',
          }
        : { tone: 'danger', text: 'This report is already resolved.' }
    })
  if (!isOpen) {
    return (
      <Stack gap="xs">
        <div>
          <Button
            variant="primary"
            size="sm"
            icon="check"
            onClick={() => setIsOpen(true)}
          >
            Resolve…
          </Button>
        </div>
        <ActionStatus line={line} />
      </Stack>
    )
  }
  return (
    <Stack gap="sm">
      <TextAreaField
        id={noteId}
        label="Note (optional)"
        hint="For yourself: what was done. The guest does not see it."
        rows={3}
        maxLength={NOTE_MAX}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <Cluster gap="sm">
        <Button
          variant="primary"
          size="sm"
          icon="check"
          isLoading={isBusy}
          onClick={() => void resolve()}
        >
          Mark resolved
        </Button>
        <Button
          variant="quiet"
          size="sm"
          disabled={isBusy}
          onClick={() => setIsOpen(false)}
        >
          Cancel
        </Button>
      </Cluster>
      <ActionStatus line={line} />
    </Stack>
  )
}
