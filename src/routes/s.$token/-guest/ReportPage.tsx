// The guest's problem report (/s/<token>/report; product spec 3.6): a category as large tiles, a few words, "Send to
// the host". The report is kept on the phone first (src/pwa/problem-outbox.ts) and sent; without a connection it
// waits there and goes out when the phone is back online. Below: what waits on this phone, and this stay's reports
// with their status. No photo yet.
import { useHydrated, useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useId, useState } from 'react'
import type { FormEvent } from 'react'
import {
  newOutboxEntry,
  pendingReports,
  stayKeyOf,
  submitReport,
} from '#/pwa/problem-outbox'
import type { OutboxEntry, SubmitResult } from '#/pwa/problem-outbox'
import { problemOutbox } from '#/pwa/problem-outbox-idb'
import { saveForOffline } from '#/pwa/save-for-offline'
import { PROBLEM_CATEGORIES, PROBLEM_MESSAGE_MAX } from '#/modules/problems'
import type { ProblemCategory } from '#/modules/problems'
import type { SendReportAnswer } from '#/server/guest/problems'
import type {
  GuestProblemView,
  GuestProblemsView,
} from '#/server/guest/problems-work'
import {
  Button,
  Card,
  EmptyState,
  Heading,
  Lede,
  Notice,
  RadioGroup,
  Stack,
  TextAreaField,
  formatSofiaDateTime,
  useLocale,
  useT,
} from '#/ui'
import type { Locale } from '#/ui'
import { EmergencyNumber } from './EmergencyNumber'
import { GuestLink } from './guest-link'
import { OUTBOX_CHANGED, sendEntryWith } from './report-outbox'
import { CATEGORY_KEYS, reportMessages } from './report-messages'

interface ReportPageProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly view: GuestProblemsView
}

type Outcome =
  | { readonly kind: 'sent'; readonly report: GuestProblemView }
  | {
      readonly kind:
        | 'saved_offline'
        | 'saved_server'
        | 'lost'
        | 'rate_limited'
        | 'not_available'
        | 'invalid'
    }

interface FieldErrors {
  readonly category?: string
  readonly message?: string
}

function outcomeOf(result: SubmitResult<SendReportAnswer>): Outcome {
  if (result.kind === 'lost') return { kind: 'lost' }
  if (result.kind === 'saved') {
    return {
      kind: result.cause === 'offline' ? 'saved_offline' : 'saved_server',
    }
  }
  const { answer } = result.outcome
  if (answer.kind === 'unavailable') return { kind: 'not_available' }
  // Blocked for a moment: the entry stays on the phone and goes out again.
  if (answer.kind === 'try_later') return { kind: 'saved_server' }
  const sent = answer.outcome
  if (sent.kind === 'reported' || sent.kind === 'already_sent') {
    return { kind: 'sent', report: sent.report }
  }
  return { kind: sent.kind }
}

function isCategory(value: string): value is ProblemCategory {
  return (PROBLEM_CATEGORIES as readonly string[]).includes(value)
}

/** This stay's reports waiting on the phone; refreshed after a send and after the layout's sync. */
function usePending(token: string, version: number) {
  const [pending, setPending] = useState<readonly OutboxEntry[]>([])
  useEffect(() => {
    let isCurrent = true
    void stayKeyOf(token)
      .then((key) => pendingReports(problemOutbox(), key))
      .then((entries) => {
        if (isCurrent) setPending(entries)
      })
      .catch(() => undefined)
    return () => {
      isCurrent = false
    }
  }, [token, version])
  return pending
}

export function ReportPage({ token, lang, view }: ReportPageProps) {
  const t = useT(reportMessages)
  const router = useRouter()
  const [version, setVersion] = useState(0)
  const pending = usePending(token, version)
  useEffect(() => {
    void saveForOffline()
  }, [])
  useEffect(() => {
    const changed = () => {
      setVersion((v) => v + 1)
      void router.invalidate()
    }
    window.addEventListener(OUTBOX_CHANGED, changed)
    return () => window.removeEventListener(OUTBOX_CHANGED, changed)
  }, [router])
  const refresh = useCallback(() => setVersion((v) => v + 1), [])
  return (
    <Stack gap="xl">
      <Stack gap="md">
        <Heading level={1} kicker={t('kicker')}>
          {t('title')}
        </Heading>
        <Lede>{t('lede')}</Lede>
        <EmergencyNumber />
      </Stack>
      {view.canReport ? (
        <ReportForm token={token} lang={lang} onSent={refresh} />
      ) : (
        <Notice tone="info" title={t('closedTitle')} announce="none">
          {t('closedText')}
        </Notice>
      )}
      <Pending pending={pending} />
      <ReportList reports={view.reports} />
    </Stack>
  )
}

function ReportForm({
  token,
  lang,
  onSent,
}: {
  readonly token: string
  readonly lang: Locale | undefined
  readonly onSent: () => void
}) {
  const t = useT(reportMessages)
  const locale = useLocale()
  const router = useRouter()
  // A fragment keeps the link on the same saved offline page. The form stays editable,
  // and a normal visit still starts with no category selected.
  const hydrated = useHydrated()
  const [selection, setCategory] = useState<string | null>(null)
  const category =
    selection ?? (hydrated && window.location.hash === '#wifi' ? 'wifi' : '')
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [isBusy, setIsBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const categoryId = useId()

  const check = (): FieldErrors => {
    const text = message.trim()
    return {
      ...(isCategory(category) ? {} : { category: t('errorCategory') }),
      ...(text === ''
        ? { message: t('errorMessage') }
        : text.length > PROBLEM_MESSAGE_MAX
          ? { message: t('errorTooLong') }
          : {}),
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const found = check()
    setErrors(found)
    if (found.category !== undefined || found.message !== undefined) {
      document
        .getElementById(
          found.category !== undefined ? categoryId : 'report-message',
        )
        ?.focus()
      return
    }
    setIsBusy(true)
    setOutcome(null)
    try {
      const entry = newOutboxEntry({
        stayKey: await stayKeyOf(token),
        category,
        message: message.trim(),
        now: new Date(),
      })
      const result = await submitReport(
        problemOutbox(),
        entry,
        sendEntryWith(token),
      )
      const next = outcomeOf(result)
      setOutcome(next)
      if (
        next.kind === 'sent' ||
        next.kind === 'saved_offline' ||
        next.kind === 'saved_server'
      ) {
        setCategory('')
        setMessage('')
      }
      onSent()
      if (next.kind === 'sent') await router.invalidate()
    } catch {
      // No crypto in this browser context (not HTTPS): nothing could be kept or sent.
      setOutcome({ kind: 'lost' })
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <Card padding="lg" as="section" title={t('title')} titleLevel={2}>
      <form noValidate onSubmit={(e) => void submit(e)} className="report-form">
        <Stack gap="lg">
          <RadioGroup
            id={categoryId}
            name="category"
            label={t('categoryLabel')}
            layout="row"
            required
            value={category}
            onChange={setCategory}
            error={errors.category}
            options={PROBLEM_CATEGORIES.map((value) => ({
              value,
              label: t(CATEGORY_KEYS[value]),
            }))}
          />
          <TextAreaField
            id="report-message"
            name="message"
            label={t('messageLabel')}
            hint={t('messageHint')}
            required
            rows={5}
            maxLength={PROBLEM_MESSAGE_MAX}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            error={errors.message}
          />
          <div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isBusy}
            >
              {t('sendButton')}
            </Button>
          </div>
          <div role="status">
            {outcome ? (
              <OutcomeNotice outcome={outcome} locale={locale} />
            ) : null}
          </div>
          <p className="report-door-hint">
            {t('doorHint')}{' '}
            <GuestLink to="/s/$token/access" token={token} lang={lang}>
              {t('accessLink')}
            </GuestLink>
          </p>
        </Stack>
      </form>
    </Card>
  )
}

function OutcomeNotice({
  outcome,
  locale,
}: {
  readonly outcome: Outcome
  readonly locale: Locale
}) {
  const t = useT(reportMessages)
  switch (outcome.kind) {
    case 'sent':
      return (
        <Notice tone="success" title={t('sentTitle')} announce="none">
          {t('sentText', {
            category: t(CATEGORY_KEYS[outcome.report.category]),
            time: formatSofiaDateTime(
              new Date(outcome.report.createdAt),
              locale,
            ),
          })}
        </Notice>
      )
    case 'saved_offline':
      return (
        <Notice tone="info" title={t('savedTitle')} announce="none">
          {t('savedText')}
        </Notice>
      )
    case 'saved_server':
      return (
        <Notice tone="info" title={t('savedTitle')} announce="none">
          {t('savedServerText')}
        </Notice>
      )
    case 'lost':
      return (
        <Notice tone="danger" title={t('lostTitle')} announce="none">
          {t('lostText')}
        </Notice>
      )
    case 'rate_limited':
      return (
        <Notice tone="warning" title={t('rateLimitedTitle')} announce="none">
          {t('rateLimitedText')}
        </Notice>
      )
    case 'not_available':
      return (
        <Notice tone="warning" title={t('notAvailableTitle')} announce="none">
          {t('notAvailableText')}
        </Notice>
      )
    case 'invalid':
      return (
        <Notice tone="danger" title={t('invalidTitle')} announce="none">
          {t('invalidText')}
        </Notice>
      )
  }
}

function Pending({ pending }: { readonly pending: readonly OutboxEntry[] }) {
  const t = useT(reportMessages)
  const locale = useLocale()
  if (pending.length === 0) return null
  return (
    <Card tone="inset" title={t('waitingTitle')} titleLevel={2}>
      <Stack gap="sm">
        <p className="ui-text">{t('waitingText')}</p>
        <ul className="report-list">
          {pending.map((entry) => (
            <li
              key={entry.clientId}
              className="report-item report-item--waiting"
            >
              {t('waitingItem', {
                category: isCategory(entry.category)
                  ? t(CATEGORY_KEYS[entry.category])
                  : entry.category,
                time: formatSofiaDateTime(new Date(entry.savedAt), locale),
              })}
            </li>
          ))}
        </ul>
      </Stack>
    </Card>
  )
}

function ReportList({
  reports,
}: {
  readonly reports: readonly GuestProblemView[]
}) {
  const t = useT(reportMessages)
  const locale = useLocale()
  const when = (iso: string) => formatSofiaDateTime(new Date(iso), locale)
  return (
    <section aria-labelledby="report-list-heading" className="report-history">
      <Stack gap="md">
        <Heading level={2} size="sm" id="report-list-heading">
          {t('listTitle')}
        </Heading>
        {reports.length === 0 ? (
          <EmptyState title={t('listEmpty')} titleLevel={3} />
        ) : (
          <ul className="report-list" aria-label={t('listLabel')}>
            {reports.map((report) => (
              <li
                key={report.id}
                className="report-item"
                data-status={report.status}
              >
                <span className="report-item__category">
                  {t(CATEGORY_KEYS[report.category])}
                </span>
                <span className="report-item__status">
                  {report.status === 'open'
                    ? t('statusOpen')
                    : t('statusResolved')}
                </span>
                <span className="report-item__time">
                  {t('sentAt', { time: when(report.createdAt) })}
                  {report.resolvedAt === null
                    ? null
                    : ` · ${t('resolvedAt', { time: when(report.resolvedAt) })}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Stack>
    </section>
  )
}
