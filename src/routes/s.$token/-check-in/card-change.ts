// One change to a guest's card, with the issuing country it suggests. Pure (no React), so it is unit-tested; the
// card (use-guest-card.ts) keeps the values and the suggested country between changes.
import type { CardField, CardValues, OwnDateField } from './form-model'

/** A field the guest types or chooses (the "no date of issue printed" tick has its own action). */
export type ChangeableField = CardField | OwnDateField

export interface CardChange {
  readonly values: CardValues
  /** The issuing country the card filled in for the guest, while the guest has not changed it; else null. */
  readonly suggestedCountry: string | null
}

/**
 * A document is usually from the country of citizenship: it is suggested once a document type is chosen, never over
 * what was chosen. Not earlier: a filled issuing country starts a document, and a child with no document would then
 * be asked for its type and number. For the same reason a type cleared again takes the suggested country with it,
 * unless the guest changed it.
 */
export function changedCard(
  current: CardValues,
  field: ChangeableField,
  value: string,
  suggestedCountry: string | null,
): CardChange {
  const kept = field === 'documentCountry' ? null : suggestedCountry
  const suggests =
    field === 'documentType' &&
    value !== '' &&
    current.documentCountry === '' &&
    current.citizenship !== ''
  const clears =
    field === 'documentType' &&
    value === '' &&
    kept !== null &&
    current.documentCountry === kept
  const country = suggests
    ? { documentCountry: current.citizenship }
    : clears
      ? { documentCountry: '' }
      : {}
  return {
    values: { ...current, ...country, [field]: value },
    suggestedCountry: suggests ? current.citizenship : clears ? null : kept,
  }
}
