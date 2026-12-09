// The pure door of the stays module: the BookingSource port, the Beds24 status mapping, the apply decision, stay
// facts and times. These import no Drizzle and no repo; the queries on `stay`, `apartment` and the Beds24 change log
// are behind index.server.ts. Not yet safe in the browser, though: the transitional line at the bottom re-exports
// getStayRecord for a server file that cannot change yet, so loading this door loads the repo until that line goes
// (the guest-links rules reach it too, through linkExpiresAt).
export { BEDS24_STATUSES } from './model/code-lists'
export { bookingSnapshotSchema } from './booking-source'
export type {
  BookingList,
  BookingSnapshot,
  BookingSource,
  GuestLinkItem,
  InvalidBooking,
  SourceError,
  WebhookError,
} from './booking-source'
export { channelFromApiSourceId } from './model/beds24-mapping'
export type { RoomMap, StayStatus } from './model/beds24-mapping'
export { decideApply } from './model/apply'
export type { ApplyContext, ApplyDecision, IgnoreReason } from './model/apply'
export { isWaitingForApartment } from './model/stay-facts'
export type { StayChangeType, StayFacts } from './model/stay-facts'
export type { StayRecord } from './model/stay-record'
export { effectiveStayTimes, linkExpiresAt } from './model/times'
export type { StayTimeSettings, StayTimes } from './model/times'

// A server-only name still re-exported here because a file that cannot change yet imports it from this door:
// src/server/guest/check-in-work.ts. It makes this door load the repo, so delete this line once that file imports
// from './index.server'.
export { getStayRecord } from './index.server'
