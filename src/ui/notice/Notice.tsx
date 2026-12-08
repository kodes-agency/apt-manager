// A boxed message: info, success, warning or danger. The icon and a spoken prefix ("Warning:") carry the tone as
// well as the colour. By default danger interrupts (role="alert") and the others wait their turn (role="status");
// a notice that is part of the page from the start can be a plain note (announce="none").
import type { ReactNode } from 'react'
import { cx } from '../class-names'
import { Icon } from '../icons'
import type { IconName } from '../icons'
import { useT } from '../locale'
import { uiMessages } from '../messages'

export type NoticeTone = 'info' | 'success' | 'warning' | 'danger'
export type NoticeAnnounce = 'assertive' | 'polite' | 'none'

const ICONS: Readonly<Record<NoticeTone, IconName>> = {
  info: 'info',
  success: 'check',
  warning: 'warning',
  danger: 'danger',
}

const PREFIX = {
  info: 'noticeInfo',
  success: 'noticeSuccess',
  warning: 'noticeWarning',
  danger: 'noticeDanger',
} as const

const ROLES: Readonly<Record<NoticeAnnounce, string>> = {
  assertive: 'alert',
  polite: 'status',
  none: 'note',
}

export interface NoticeProps {
  readonly tone: NoticeTone
  readonly title?: ReactNode
  readonly announce?: NoticeAnnounce
  /** Buttons or links under the text. */
  readonly actions?: ReactNode
  readonly children?: ReactNode
}

export function Notice({
  tone,
  title,
  announce = tone === 'danger' ? 'assertive' : 'polite',
  actions,
  children,
}: NoticeProps) {
  const t = useT(uiMessages)
  return (
    <div
      className={cx('ui-notice', `ui-notice--${tone}`)}
      role={ROLES[announce]}
    >
      <span className="ui-notice__icon">
        <Icon name={ICONS[tone]} />
      </span>
      <div className="ui-notice__body">
        {title ? (
          <p className="ui-notice__title">
            <span className="ui-visually-hidden">{t(PREFIX[tone])} </span>
            {title}
          </p>
        ) : (
          <span className="ui-visually-hidden">{t(PREFIX[tone])} </span>
        )}
        {children ? <div className="ui-notice__text">{children}</div> : null}
        {actions ? <div className="ui-notice__actions">{actions}</div> : null}
      </div>
    </div>
  )
}
