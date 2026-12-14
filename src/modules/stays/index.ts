// The pure door of the stays module: the BookingSource port, the Beds24 status mapping, the apply decision, stay
// facts and times. These import no Drizzle and no repo; the queries on `stay`, `apartment` and the Beds24 change log
// are behind index.server.ts.
export { BEDS24_STATUSES } from './model/code-lists'
export type { StayChannel } from './model/code-lists'
export { bookingSnapshotSchema } from './booking-source'
export type {
  BookingList,
  BookingSnapshot,
  BookingSource,
  GuestLinkItem,
  LinkChatTarget,
  InvalidBooking,
  SourceError,
  WebhookError,
} from './booking-source'
export { channelFromApiSourceId, matchesLinkChat } from './model/beds24-mapping'
export type { RoomMap, StayStatus } from './model/beds24-mapping'
export { decideApply } from './model/apply'
export type { ApplyContext, ApplyDecision, IgnoreReason } from './model/apply'
export { isWaitingForApartment } from './model/stay-facts'
export type { StayChangeType, StayFacts } from './model/stay-facts'
export type { StayRecord } from './model/stay-record'
export {
  effectiveStayTimes,
  linkExpiresAt,
  overrideKeepsBookedDays,
} from './model/times'
export type { StayTimeSettings, StayTimes } from './model/times'
