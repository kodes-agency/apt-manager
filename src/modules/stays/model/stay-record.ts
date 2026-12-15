// The stay read model other modules and flows work from: the apply facts plus the columns the apply
// rules do not touch, and the derived short id. Times in it are the stored ones; use effectiveStayTimes for the
// times that count.
import { stayShortId } from '#/shared/ids'
import type { StayFacts } from './stay-facts'

/** The stay columns outside StayFacts, as the repo reads them. */
export interface StayExtraColumns {
  readonly estiPortalConfirmedAt?: Date | null
  readonly leftEarlyOn: string | null // Sofia calendar day
  readonly estiPriceOverride: string | null // decimal string, euro
  readonly fallbackShownAt: Date | null
  readonly purgedAt: Date | null
  /**
   * The stored lead name could not be decrypted (`leadName` is then null). Not part of StayFacts, so the apply rules
   * and `sameStayContent` do not see it; the repo keeps the stored ciphertext on an update meanwhile.
   */
  readonly leadNameUnreadable: boolean
  /**
   * A lead name ciphertext is stored (readable or not). True also when the read skipped decrypting the name
   * (`decryptName: false`), where `leadName` is null and `leadNameUnreadable` false whatever is stored.
   */
  readonly leadNameStored: boolean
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
    estiPortalConfirmedAt: extra.estiPortalConfirmedAt ?? null,
    leftEarlyOn: extra.leftEarlyOn,
    estiPriceOverride: extra.estiPriceOverride,
    fallbackShownAt: extra.fallbackShownAt,
    purgedAt: extra.purgedAt,
    leadNameUnreadable: extra.leadNameUnreadable,
    leadNameStored: extra.leadNameStored,
    shortId: stayShortId(facts.beds24BookingId),
  }
}
