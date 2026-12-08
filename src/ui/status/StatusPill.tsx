// A stay's status at a glance. Four kinds, one per status the admin tracks (product spec 3.7: link, check-in,
// door code, ЕСТИ), each with its own mark, plus "needs attention". The tone says how it is going; the words say
// exactly what. The kind is spoken before the value ("Door code: confirmed") and shown when `showKind` is set.
import type { ReactNode } from 'react'
import { cx } from '../class-names'
import { Icon } from '../icons'
import type { IconName } from '../icons'
import { useT } from '../locale'
import { uiMessages } from '../messages'

export type StatusKind = 'link' | 'checkIn' | 'doorCode' | 'esti' | 'attention'

/**
 * - `waiting`: nothing to do yet (not due, not started)
 * - `progress`: on its way (written, pending, guests missing)
 * - `done`: finished well (opened, complete, confirmed, submitted)
 * - `problem`: needs the owner (failed, revoke unverified, correction due)
 */
export type StatusTone = 'waiting' | 'progress' | 'done' | 'problem'

const KIND_ICONS: Readonly<Record<StatusKind, IconName>> = {
  link: 'link',
  checkIn: 'person',
  doorCode: 'key',
  esti: 'ledger',
  attention: 'flag',
}

const KIND_LABELS = {
  link: 'kindLink',
  checkIn: 'kindCheckIn',
  doorCode: 'kindDoorCode',
  esti: 'kindEsti',
  attention: 'kindAttention',
} as const

export interface StatusPillProps {
  readonly kind: StatusKind
  /** Ignored for `attention`, which always stands out. */
  readonly tone?: StatusTone
  readonly showKind?: boolean
  /** The value, e.g. "Confirmed". Defaults to "Needs attention" for that kind. */
  readonly children?: ReactNode
}

export function StatusPill({
  kind,
  tone = 'waiting',
  showKind = false,
  children,
}: StatusPillProps) {
  const t = useT(uiMessages)
  const kindLabel = t(KIND_LABELS[kind])
  const isAttention = kind === 'attention'
  return (
    <span
      className={cx(
        'ui-pill',
        isAttention ? 'ui-pill--attention' : `ui-pill--${tone}`,
      )}
    >
      <Icon name={KIND_ICONS[kind]} />
      {showKind && !isAttention ? (
        <span className="ui-pill__kind">{kindLabel}</span>
      ) : (
        <span className="ui-visually-hidden">
          {isAttention && !children ? '' : `${kindLabel}: `}
        </span>
      )}
      <span className="ui-pill__value">
        {children ?? (isAttention ? kindLabel : null)}
      </span>
    </span>
  )
}
