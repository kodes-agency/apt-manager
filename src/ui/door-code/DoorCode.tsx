// The door code (decision 99): very large, high-contrast digits grouped for reading ("482 915"), read out digit by
// digit by screen readers, a copy button and the times it works. The digits are shown to sighted readers and
// hidden from screen readers, which get the spelled-out text instead: a generic element's aria-label is ignored
// by several screen readers (ARIA 1.2 forbids naming it), so plain hidden text is the reliable way. The digits are
// marked translate="no": a browser's page translation would otherwise reformat or reword them.
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '../button/Button'
import { formatSofiaDateTime } from '../format'
import type { HeadingLevel } from '../text/Heading'
import { useLocale, useT } from '../locale'
import { uiMessages } from '../messages'
import { groupDigits, spellDigits } from './digits'

const FEEDBACK_MS = 4000
const LONG_CODE = 7

type CopyState = 'idle' | 'copied' | 'failed'

export interface DoorCodeProps {
  readonly code: string
  readonly validFrom: Date
  readonly validUntil: Date
  /** Which door, e.g. "Front door". Defaults to "Door code". */
  readonly label?: ReactNode
  readonly headingLevel?: HeadingLevel
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // No clipboard (an old in-app browser, or permission refused): the guest reads the digits instead.
    return false
  }
}

export function DoorCode({
  code,
  validFrom,
  validUntil,
  label,
  headingLevel = 2,
}: DoorCodeProps) {
  const t = useT(uiMessages)
  const locale = useLocale()
  const headingId = useId()
  const [copyState, setCopyState] = useState<CopyState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const Heading = `h${headingLevel}` as const
  const digits = code.replace(/\s+/g, '')

  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async () => {
    const isCopied = await copyText(digits)
    setCopyState(isCopied ? 'copied' : 'failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopyState('idle'), FEEDBACK_MS)
  }

  return (
    <section className="ui-door-code" aria-labelledby={headingId}>
      <Heading id={headingId} className="ui-door-code__label">
        {label ?? t('doorCode')}
      </Heading>
      <p className="ui-door-code__digits">
        <span
          className="ui-door-code__groups"
          aria-hidden="true"
          translate="no"
          data-long={digits.length >= LONG_CODE || undefined}
        >
          {groupDigits(digits).map((group, index) => (
            <span className="ui-door-code__group" key={index}>
              {group}
            </span>
          ))}
        </span>
        <span className="ui-visually-hidden">
          {t('spokenCode', { digits: spellDigits(digits) })}
        </span>
      </p>
      <p className="ui-door-code__validity">
        {t('validFromUntil', {
          from: formatSofiaDateTime(validFrom, locale),
          until: formatSofiaDateTime(validUntil, locale),
        })}
      </p>
      <div className="ui-door-code__actions">
        <Button variant="secondary" icon="copy" onClick={copy}>
          {t('copyCode')}
        </Button>
        <p className="ui-door-code__feedback" role="status">
          {copyState === 'copied' ? t('copied') : null}
          {copyState === 'failed' ? t('copyFailed') : null}
        </p>
      </div>
    </section>
  )
}
