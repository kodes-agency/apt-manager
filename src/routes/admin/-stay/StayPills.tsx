// The four status pills of a stay, in the spec's order (link, check-in, door code, ЕСТИ).
import type { StayAdminStatus } from '#/server/admin/stays-work'
import { BLOCKER_WORDS } from '../-ops/esti-words'
import { StatusPill } from '#/ui'
import {
  CHECK_IN_WORDS,
  DOOR_CODE_WORDS,
  ESTI_WORDS,
  LINK_WORDS,
} from './status-words'

export interface StayPillsProps {
  readonly statuses: StayAdminStatus
  /** Show "Link:", "Check-in:" before each value (the stay page); the list keeps them for screen readers only. */
  readonly showKind?: boolean
}

export function StayPills({ statuses, showKind = false }: StayPillsProps) {
  return (
    <ul className="stay-pills" aria-label="Statuses">
      <li>
        <StatusPill kind="link" tone={statuses.link.tone} showKind={showKind}>
          {LINK_WORDS[statuses.link.value]}
        </StatusPill>
      </li>
      <li>
        <StatusPill
          kind="checkIn"
          tone={statuses.checkIn.tone}
          showKind={showKind}
        >
          {CHECK_IN_WORDS[statuses.checkIn.value]}
        </StatusPill>
      </li>
      <li>
        <StatusPill
          kind="doorCode"
          tone={statuses.doorCode.tone}
          showKind={showKind}
        >
          {DOOR_CODE_WORDS[statuses.doorCode.value]}
        </StatusPill>
      </li>
      <li>
        <StatusPill kind="esti" tone={statuses.esti.tone} showKind={showKind}>
          {statuses.esti.reason
            ? BLOCKER_WORDS[statuses.esti.reason]
            : !showKind && statuses.esti.value === 'ready'
              ? 'Check export'
              : ESTI_WORDS[statuses.esti.value]}
        </StatusPill>
      </li>
    </ul>
  )
}
