// Shapes the guest link rules work on: the stored link and the few stay fields they need. Dates are instants
// (Date) or Sofia calendar days ('YYYY-MM-DD').
import type { StayRecord, StayTimes } from '#/modules/stays'
import type {
  GUEST_LINK_REVOKE_REASONS,
  LINK_WRITE_ERROR_KINDS,
} from './code-lists'

export type LinkRevokeReason = (typeof GUEST_LINK_REVOKE_REASONS)[number]
export type LinkWriteErrorKind = (typeof LINK_WRITE_ERROR_KINDS)[number]

/** A guest_link row as the rules see it. The encrypted URL is not needed here. */
export interface GuestLinkRecord {
  readonly id: string
  readonly stayId: string
  readonly tokenHash: string
  readonly expiresAt: Date
  readonly revokedAt: Date | null
  readonly revokeReason: LinkRevokeReason | null
  /** 1 keeps a cancelled stay's link working while its door code is protected. */
  readonly revokeHeld: boolean
  readonly writtenAt: Date | null
  readonly writeAttempts: number
  readonly lastWriteError: LinkWriteErrorKind | null
  readonly firstOpenedAt: Date | null
  readonly lastOpenedAt: Date | null
}

/**
 * The stay fields the link rules read. `checkInAt` and `checkOutAt` are the EFFECTIVE times
 * (`effectiveStayTimes` from #/modules/stays), never the raw stored columns; null while not set.
 */
export type StayForLink = Pick<
  StayRecord,
  'id' | 'status' | 'arrivalOn' | 'departureOn'
> &
  StayTimes
