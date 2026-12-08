// The stay read model other modules and flows work from (decision D1): the apply facts plus the columns the apply
// rules do not touch, and the derived short id. Times in it are the stored ones; use effectiveStayTimes for the
// times that count.
import { stayShortId } from '#/shared/ids'
import type { StayFacts } from './stay-facts'

/** The stay columns outside StayFacts, as the repo reads them. */
export interface StayExtraColumns {
  readonly leftEarlyOn: string | null // Sofia calendar day
  readonly estiPriceOverride: string | null // decimal string, euro
  readonly fallbackShownAt: Date | null
  readonly purgedAt: Date | null
  /**
   * The stored lead name could not be decrypted (`leadName` is then null). Not part of StayFacts, so the apply rules
   * and `sameStayContent` do not see it; the repo keeps the stored ciphertext on an update meanwhile.
   */
  readonly leadNameUnreadable: boolean
}

export type StayRecord = StayFacts &
  StayExtraColumns & {
    /** `stayShortId(beds24BookingId)`: not personal, never changes; for key names, alerts and audit. */
    readonly shortId: string
  }

/** Builds the read model; the short id is always derived here, never stored or passed in. */
export function stayRecordOf(
  facts: StayFacts,
  extra: StayExtraColumns,
): StayRecord {
  return {
    ...facts,
    leftEarlyOn: extra.leftEarlyOn,
    estiPriceOverride: extra.estiPriceOverride,
    fallbackShownAt: extra.fallbackShownAt,
    purgedAt: extra.purgedAt,
    leadNameUnreadable: extra.leadNameUnreadable,
    shortId: stayShortId(facts.beds24BookingId),
  }
}
