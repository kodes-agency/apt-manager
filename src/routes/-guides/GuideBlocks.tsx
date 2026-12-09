// The guide blocks as the guest reads them, also used by the owner's preview. All text is shown as text (never as
// HTML), in the page's language with the other one as the fallback; `lang` marks a fallback for screen readers.
import { useEffect, useId, useRef, useState } from 'react'
import { isWebLink } from '#/modules/guides'
import type { GuideBlockContent } from '#/modules/guides'
import {
  Button,
  Icon,
  Prose,
  VisuallyHidden,
  buttonClassName,
  useLocale,
  useT,
} from '#/ui'
import { guideMessages } from './guide-messages'
import { localText, paragraphsOf } from './local-text'
import type { GuideText } from './local-text'

type BlockOf<TType extends GuideBlockContent['type']> = Extract<
  GuideBlockContent,
  { type: TType }
>['content']

function Paragraphs({ text }: { readonly text: GuideText }) {
  const locale = useLocale()
  const shown = localText(text, locale)
  return paragraphsOf(shown.text).map((paragraph, index) => (
    <p key={index} lang={shown.lang === locale ? undefined : shown.lang}>
      {paragraph}
    </p>
  ))
}

function TextBlock({
  content,
  isOpening,
}: {
  readonly content: BlockOf<'text'>
  readonly isOpening: boolean
}) {
  // The guide's opening text gets the book's drop cap (Prose); later ones are plain running text.
  return isOpening ? (
    <Prose>
      <Paragraphs text={content.body} />
    </Prose>
  ) : (
    <div className="guide-text">
      <Paragraphs text={content.body} />
    </div>
  )
}

function LocalSpan({ text }: { readonly text: GuideText }) {
  const locale = useLocale()
  const shown = localText(text, locale)
  return (
    <span lang={shown.lang === locale ? undefined : shown.lang}>
      {shown.text}
    </span>
  )
}

function StepsBlock({ content }: { readonly content: BlockOf<'steps'> }) {
  const t = useT(guideMessages)
  return (
    <ol className="guide-steps" role="list">
      {content.steps.map((step, index) => (
        <li key={index} className="guide-steps__step">
          <span className="guide-steps__number" aria-hidden>
            {index + 1}
          </span>
          <p className="guide-steps__text">
            <VisuallyHidden>
              {t('stepLabel', { number: index + 1 })}:{' '}
            </VisuallyHidden>
            <LocalSpan text={step.text} />
          </p>
        </li>
      ))}
    </ol>
  )
}

function ChecklistBlock({
  content,
}: {
  readonly content: BlockOf<'checklist'>
}) {
  const t = useT(guideMessages)
  const hintId = useId()
  return (
    <div className="guide-checklist">
      <p className="guide-checklist__hint" id={hintId}>
        {t('checklistHint')}
      </p>
      <ul className="guide-checklist__items" role="list">
        {content.items.map((item, index) => (
          <li key={index}>
            <label className="guide-checklist__item">
              <input type="checkbox" aria-describedby={hintId} />
              <LocalSpan text={item} />
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

type CopyState = 'idle' | 'copied' | 'failed'
const COPIED_FOR_MS = 2_500

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    return false
  }
}

function InfoCardBlock({
  content,
}: {
  readonly content: BlockOf<'info_card'>
}) {
  const t = useT(guideMessages)
  const locale = useLocale()
  const label = localText(content.label, locale)
  const [state, setState] = useState<CopyState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const copy = async () => {
    const copied = await copyText(content.value)
    setState(copied ? 'copied' : 'failed')
    if (timer.current) clearTimeout(timer.current)
    if (copied)
      timer.current = setTimeout(() => setState('idle'), COPIED_FOR_MS)
  }
  return (
    <div className="guide-info">
      <p
        className="guide-info__label"
        lang={label.lang === locale ? undefined : label.lang}
      >
        {label.text}
      </p>
      <p className="guide-info__value" translate="no">
        {content.value}
      </p>
      <div className="guide-info__actions">
        <Button
          variant={state === 'copied' ? 'primary' : 'secondary'}
          icon={state === 'copied' ? 'check' : 'copy'}
          aria-label={
            state === 'copied'
              ? t('copied')
              : t('copyLabel', { label: label.text })
          }
          onClick={() => void copy()}
        >
          {state === 'copied' ? t('copied') : t('copy')}
        </Button>
        {/* The button already shows "Copied"; the status says it to a screen reader and shows a failure. */}
        <p
          className={
            state === 'failed'
              ? 'guide-info__status'
              : 'guide-info__status ui-visually-hidden'
          }
          role="status"
        >
          {state === 'copied'
            ? t('copied')
            : state === 'failed'
              ? t('copyFailed')
              : ''}
        </p>
      </div>
    </div>
  )
}

function LinkButtonBlock({
  content,
}: {
  readonly content: BlockOf<'link_button'>
}) {
  const t = useT(guideMessages)
  const locale = useLocale()
  const label = localText(content.label, locale)
  const isWeb = isWebLink(content.url)
  return (
    <p className="guide-link">
      <a
        href={content.url}
        className={buttonClassName({
          variant: 'primary',
          size: 'lg',
          isWide: true,
        })}
        {...(isWeb ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        <span className="ui-button__label">
          <span lang={label.lang === locale ? undefined : label.lang}>
            {label.text}
          </span>
          {isWeb ? <VisuallyHidden> {t('newTab')}</VisuallyHidden> : null}
          <Icon name="arrow" />
        </span>
      </a>
    </p>
  )
}

/** One block. A type this page does not know is left out. */
export function GuideBlockView({
  block,
  isOpening,
}: {
  readonly block: GuideBlockContent
  readonly isOpening: boolean
}) {
  switch (block.type) {
    case 'text':
      return <TextBlock content={block.content} isOpening={isOpening} />
    case 'steps':
      return <StepsBlock content={block.content} />
    case 'checklist':
      return <ChecklistBlock content={block.content} />
    case 'info_card':
      return <InfoCardBlock content={block.content} />
    case 'link_button':
      return <LinkButtonBlock content={block.content} />
  }
}
