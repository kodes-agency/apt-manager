// "Scan your document" in a guest card: the choice of ID card or passport, the camera screen, and afterwards what the
// guest must check. The scanner's code (camera, OCR, the MRZ parser) loads only on the first tap. A blocked camera
// first gets "open this page in your browser" with a one-tap copy of the link (decision 93); the typed form below
// always works.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import {
  Button,
  Notice,
  RadioGroup,
  Stack,
  Text,
  formatDay,
  useLocale,
  useT,
} from '#/ui'
import { loadLiveScanner } from '#/modules/mrz'
import type { CameraProblem, FlowDocument, ScanResult } from '#/modules/mrz'
import type { ScanSuggestions } from '../scanner'
import type { LiveScannerView, ScannerModule } from './LiveScannerView'
import { scannerMessages } from './messages'
import type { ScannerT } from './messages'
import { scanFillOf } from './scan-fill'
import type { ScanFill, ScanNotice } from './scan-fill'
import './scanner.css'

export interface ScanPanelProps {
  /** Today in Sofia (the form's), for the birth century and the possible dates of issue. */
  readonly today: string
  /** Puts scanned values into the card; the guest checks them there. */
  readonly onFill: (values: ScanSuggestions) => void
}

type Problem = CameraProblem | 'stopped' | 'loadFailed'
type PanelState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly doc: FlowDocument }
  | {
      readonly kind: 'camera'
      readonly doc: FlowDocument
      readonly scanner: ScannerModule
      readonly View: typeof LiveScannerView
    }
  | { readonly kind: 'problem'; readonly problem: Problem }
  | {
      readonly kind: 'filled'
      readonly fill: ScanFill
      readonly issuePick: string
    }

const NOTICE_TEXT = {
  cyrillic: 'noticeCyrillic',
  latin: 'noticeLatin',
  truncated: 'noticeTruncated',
  nameUnsure: 'noticeNameUnsure',
  sex: 'noticeSex',
  issueDeduced: 'noticeIssueDeduced',
  issueType: 'noticeIssueType',
  egnMissing: 'noticeEgnMissing',
  egnChecksum: 'noticeEgnChecksum',
  citizenship: 'noticeCitizenship',
  residencePermit: 'noticeResidencePermit',
  notPassportOrCard: 'noticeNotPassportOrCard',
  issuingCountry: 'noticeIssuingCountry',
  birthDate: 'noticeBirthDate',
  birthYear: 'noticeBirthYear',
  documentNumber: 'noticeDocumentNumber',
  singleName: 'noticeSingleName',
  noName: 'noticeNoName',
  notVerified: 'noticeNotVerified',
} as const satisfies Record<ScanNotice, Parameters<ScannerT>[0]>

const PROBLEM_TEXT = {
  denied: 'deniedText',
  unsupported: 'blockedText',
  insecure: 'blockedText',
  missing: 'missingText',
  busy: 'busyText',
  error: 'errorText',
  stopped: 'stoppedText',
  loadFailed: 'loadFailed',
} as const satisfies Record<Problem, Parameters<ScannerT>[0]>

/** The camera cannot be used in this browser at all: the guest is sent to a real browser with the link. */
const isBlocked = (problem: Problem) =>
  problem === 'denied' || problem === 'unsupported' || problem === 'insecure'

const NONE = 'none'

export function ScanPanel({ today, onFill }: ScanPanelProps) {
  const t = useT(scannerMessages)
  const [state, setState] = useState<PanelState>({ kind: 'idle' })
  const resultRef = useRef<HTMLDivElement>(null)

  async function choose(doc: FlowDocument) {
    setState({ kind: 'loading', doc })
    // The camera screen and the scanner load together on the first tap, so neither weighs on the check-in page.
    const loaded = await Promise.all([
      loadLiveScanner(),
      import('./LiveScannerView'),
    ]).catch(() => null)
    if (loaded === null) {
      setState({ kind: 'problem', problem: 'loadFailed' })
      return
    }
    const [scanner, { LiveScannerView: View }] = loaded
    const unavailable = scanner.cameraUnavailable()
    setState(
      unavailable === null
        ? { kind: 'camera', doc, scanner, View }
        : { kind: 'problem', problem: unavailable },
    )
  }

  const onCaptured = useCallback(
    (result: ScanResult) => {
      const fill = scanFillOf(result)
      onFill(fill.values)
      setState({ kind: 'filled', fill, issuePick: '' })
    },
    [onFill],
  )
  const onProblem = useCallback((problem: CameraProblem | 'stopped') => {
    setState({ kind: 'problem', problem })
  }, [])
  const onClose = useCallback(() => setState({ kind: 'idle' }), [])

  // After a scan, the guest's attention goes to what to check.
  useEffect(() => {
    if (state.kind === 'filled') resultRef.current?.focus()
  }, [state.kind])

  function pickIssueDate(value: string) {
    if (state.kind !== 'filled') return
    setState({ ...state, issuePick: value })
    onFill({ documentIssuedOn: value === NONE ? '' : value })
  }

  return (
    <section className="scan-panel" aria-labelledby="scan-panel-title">
      <Stack gap="sm">
        <h3 id="scan-panel-title" className="scan-panel__title">
          {t('scanTitle')}
        </h3>
        {state.kind === 'filled' ? (
          <FilledView
            ref={resultRef}
            t={t}
            fill={state.fill}
            issuePick={state.issuePick}
            onPick={pickIssueDate}
          />
        ) : (
          <Text size="sm" tone="soft">
            {t('scanIntro')}
          </Text>
        )}
        {state.kind === 'problem' ? (
          <ProblemView
            t={t}
            problem={state.problem}
            onRetry={() => setState({ kind: 'idle' })}
          />
        ) : null}
        {state.kind === 'filled' ? (
          <div>
            <Button
              variant="quiet"
              size="sm"
              onClick={() => setState({ kind: 'idle' })}
            >
              {t('scanAgain')}
            </Button>
          </div>
        ) : null}
        {state.kind === 'idle' ||
        state.kind === 'loading' ||
        state.kind === 'camera' ? (
          <DocumentChoice
            t={t}
            loading={state.kind === 'loading' ? state.doc : null}
            onChoose={(doc) => void choose(doc)}
          />
        ) : null}
        <p className="scan-panel__privacy">
          <svg viewBox="0 0 16 18" aria-hidden="true" focusable="false">
            <rect x="1" y="8" width="14" height="9" rx="2" />
            <path d="M4.5 8V5.5a3.5 3.5 0 0 1 7 0V8" />
          </svg>
          <span>{t('privacy')}</span>
        </p>
      </Stack>
      {state.kind === 'camera' ? (
        <state.View
          scanner={state.scanner}
          doc={state.doc}
          today={today}
          onCaptured={onCaptured}
          onProblem={onProblem}
          onClose={onClose}
        />
      ) : null}
    </section>
  )
}

function DocumentChoice({
  t,
  loading,
  onChoose,
}: {
  readonly t: ScannerT
  readonly loading: FlowDocument | null
  readonly onChoose: (doc: FlowDocument) => void
}) {
  const choices = [
    { doc: 'id', title: t('chooseId'), hint: t('chooseIdHint') },
    {
      doc: 'passport',
      title: t('choosePassport'),
      hint: t('choosePassportHint'),
    },
  ] as const
  return (
    <div className="scan-panel__choices">
      {choices.map((choice) => (
        <button
          key={choice.doc}
          type="button"
          className="scan-choice"
          data-doc={choice.doc}
          disabled={loading !== null}
          aria-busy={loading === choice.doc}
          onClick={() => onChoose(choice.doc)}
        >
          <DocumentGlyph doc={choice.doc} />
          <span className="scan-choice__text">
            <span className="scan-choice__title">{choice.title}</span>
            <span className="scan-choice__hint">
              {loading === choice.doc ? t('loading') : choice.hint}
            </span>
          </span>
        </button>
      ))}
    </div>
  )
}

/** A card or a passport page with its code lines at the bottom. */
function DocumentGlyph({ doc }: { readonly doc: FlowDocument }) {
  const isPage = doc === 'passport'
  return (
    <svg
      className="scan-choice__glyph"
      viewBox="0 0 64 44"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        className="scan-choice__paper"
        x="2"
        y={isPage ? 1 : 4}
        width="60"
        height={isPage ? 42 : 37}
        rx={isPage ? 2 : 5}
      />
      {(isPage ? [31, 36] : [25, 30, 35]).map((y) => (
        <rect
          key={y}
          className="scan-choice__mrz"
          x="7"
          y={y}
          width="50"
          height="2.4"
          rx="1"
        />
      ))}
      {isPage ? (
        <rect
          className="scan-choice__photo"
          x="7"
          y="6"
          width="14"
          height="18"
          rx="1"
        />
      ) : null}
    </svg>
  )
}

function ProblemView({
  t,
  problem,
  onRetry,
}: {
  readonly t: ScannerT
  readonly problem: Problem
  readonly onRetry: () => void
}) {
  if (isBlocked(problem)) {
    return (
      <Notice tone="warning" title={t('blockedTitle')}>
        <Stack gap="sm">
          <span>{t(PROBLEM_TEXT[problem])}</span>
          <CopyLink t={t} />
        </Stack>
      </Notice>
    )
  }
  return (
    <Notice
      tone="warning"
      actions={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('tryAgain')}
        </Button>
      }
    >
      {t(PROBLEM_TEXT[problem])}
    </Notice>
  )
}

function CopyLink({ t }: { readonly t: ScannerT }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied('copied')
    } catch {
      setCopied('failed')
    }
  }
  return (
    <span className="scan-panel__copy">
      <Button
        variant="secondary"
        size="sm"
        icon="copy"
        onClick={() => void copy()}
      >
        {t('copyLink')}
      </Button>
      <span role="status">
        {copied === 'copied' ? t('linkCopied') : null}
        {copied === 'failed' ? t('copyFailed') : null}
      </span>
    </span>
  )
}

function FilledView({
  ref,
  t,
  fill,
  issuePick,
  onPick,
}: {
  readonly ref: Ref<HTMLDivElement>
  readonly t: ScannerT
  readonly fill: ScanFill
  readonly issuePick: string
  readonly onPick: (value: string) => void
}) {
  const locale = useLocale()
  return (
    <div ref={ref} tabIndex={-1} className="scan-panel__result">
      <Stack gap="sm">
        <Notice tone="success" title={t('filledTitle')}>
          <Stack gap="xs">
            <span>{t('filledText')}</span>
            {fill.notices.length > 0 ? (
              <ul className="scan-panel__notices">
                {fill.notices.map((notice) => (
                  <li key={notice}>{t(NOTICE_TEXT[notice])}</li>
                ))}
              </ul>
            ) : null}
          </Stack>
        </Notice>
        {fill.issueChoices.length > 0 ? (
          <RadioGroup
            name="scan-issue-date"
            label={t('issuePickLabel')}
            hint={t('issuePickHint')}
            value={issuePick}
            onChange={onPick}
            options={[
              ...fill.issueChoices.map((day) => ({
                value: day,
                label: formatDay(day, locale),
              })),
              { value: NONE, label: t('issuePickNone') },
            ]}
          />
        ) : null}
      </Stack>
    </div>
  )
}
