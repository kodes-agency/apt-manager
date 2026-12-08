// Running text helpers. Prose sets long guest text (guides, house rules) with the book's rhythm.
import type { ReactNode } from 'react'
import { cx } from '../class-names'

export type TextSize = 'sm' | 'base' | 'lg'
export type TextTone = 'default' | 'soft' | 'faint'

export interface TextProps {
  readonly as?: 'p' | 'span' | 'div'
  readonly size?: TextSize
  readonly tone?: TextTone
  /** Lining, equal-width figures: times, amounts, codes in running text. */
  readonly isNumeric?: boolean
  readonly className?: string
  readonly id?: string
  readonly children: ReactNode
}

export function Text({
  as: Tag = 'p',
  size = 'base',
  tone = 'default',
  isNumeric = false,
  className,
  id,
  children,
}: TextProps) {
  return (
    <Tag
      id={id}
      className={cx(
        'ui-text',
        `ui-text--${size}`,
        tone !== 'default' && `ui-text--${tone}`,
        isNumeric && 'ui-text--numeric',
        className,
      )}
    >
      {children}
    </Tag>
  )
}

/** The opening paragraph of a page: larger, softer. */
export function Lede({ children }: { readonly children: ReactNode }) {
  return <p className="ui-lede">{children}</p>
}

/** A small capitalised label above content. Not a heading; use Heading's `kicker` for that. */
export function Kicker({ children }: { readonly children: ReactNode }) {
  return <p className="ui-kicker">{children}</p>
}

/** Long-form text from the guidebook or house rules: paragraphs, lists and links get the book's spacing. */
export function Prose({ children }: { readonly children: ReactNode }) {
  return <div className="ui-prose">{children}</div>
}

/** Text for screen readers only. */
export function VisuallyHidden({ children }: { readonly children: ReactNode }) {
  return <span className="ui-visually-hidden">{children}</span>
}
