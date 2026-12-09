// The apartments: the two fixed rows (migration 0005) with the columns flows need (the room map, the ЕСТИ rows, the
// door-code pages). The rows themselves come from the migration; the owner edits only the ЕСТИ fields (place uin,
// floor, default night price) in Settings, through `parseApartmentEsti` and `updateApartmentEsti`.
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import type { StaysDb } from './repo'
import { apartment } from './schema'

export interface ApartmentRecord {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly beds24RoomId: number
  readonly floor: number | null
  readonly estiPlaceUin: string | null
  /** Euro as Postgres numeric text (e.g. "120.00"), or null when not set. */
  readonly estiAvgNightPrice: string | null
  readonly sortOrder: number
}

/** Every apartment, by `sort_order` (then code, so the order is stable). */
export async function listApartments(
  db: StaysDb,
): Promise<readonly ApartmentRecord[]> {
  return db
    .select({
      id: apartment.id,
      code: apartment.code,
      name: apartment.name,
      beds24RoomId: apartment.beds24RoomId,
      floor: apartment.floor,
      estiPlaceUin: apartment.estiPlaceUin,
      estiAvgNightPrice: apartment.estiAvgNightPrice,
      sortOrder: apartment.sortOrder,
    })
    .from(apartment)
    .orderBy(asc(apartment.sortOrder), asc(apartment.code))
}

/** One apartment's code (A10), for alert subjects, audit details and the stay page; null when unknown. */
export async function getApartmentCode(
  db: StaysDb,
  apartmentId: string | null,
): Promise<string | null> {
  if (apartmentId === null) return null
  const rows = await db
    .select({ code: apartment.code })
    .from(apartment)
    .where(eq(apartment.id, apartmentId))
  return rows.at(0)?.code ?? null
}

/** The column names of the ЕСТИ fields, as `apartment_changed` names them. */
export const APARTMENT_ESTI_FIELDS = [
  'esti_place_uin',
  'floor',
  'esti_avg_night_price',
] as const
export type ApartmentEstiField = (typeof APARTMENT_ESTI_FIELDS)[number]

export interface ApartmentEstiValues {
  readonly estiPlaceUin: string | null
  readonly floor: number | null
  /** Normalised to two decimals ("120.00"), like Postgres numeric text. */
  readonly estiAvgNightPrice: string | null
}

/** Form field name to a plain message; only the fields that are wrong. */
export type ApartmentEstiIssues = Readonly<
  Partial<Record<keyof ApartmentEstiValues, string>>
>

const PLACE_UIN_MAX = 40
const FLOOR_MIN = -5
const FLOOR_MAX = 200
const PRICE_MAX = 99_999.99

/** A form value: a string (empty clears the field) or, for the floor, a number. */
const formText = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())

// ЕСТИ's own ids are Cyrillic with inner hyphens (СФ-3РФ-1Ц9-А0); a leading hyphen, = + @ and full-width
// look-alikes stay refused, so the id can never start like a spreadsheet formula.
const PLACE_UIN_PATTERN = new RegExp(
  `^[\\p{L}\\p{N}][\\p{L}\\p{N}-]{0,${PLACE_UIN_MAX - 1}}$`,
  'u',
)

const placeUin = formText.refine(
  (v) => v === '' || PLACE_UIN_PATTERN.test(v),
  `Letters, digits and inner hyphens only, at most ${PLACE_UIN_MAX}. Leave it empty to clear it.`,
)
const floor = formText.refine(
  (v) =>
    v === '' ||
    (/^-?\d{1,3}$/.test(v) && Number(v) >= FLOOR_MIN && Number(v) <= FLOOR_MAX),
  `A whole number from ${FLOOR_MIN} to ${FLOOR_MAX}, or empty.`,
)
const price = formText.refine(
  (v) =>
    v === '' || (/^\d{1,6}(\.\d{1,2})?$/.test(v) && Number(v) <= PRICE_MAX),
  `Euro, 0 to ${PRICE_MAX}, at most two decimals (like 120 or 85.50), or empty.`,
)

const estiSchema = z.object({
  estiPlaceUin: placeUin,
  floor,
  estiAvgNightPrice: price,
})

/** Checks the owner's form values; nothing is stored unless every field is right. */
export function parseApartmentEsti(
  value: unknown,
): Result<ApartmentEstiValues, ApartmentEstiIssues> {
  const parsed = estiSchema.safeParse(value)
  if (!parsed.success) {
    const issues: Partial<Record<keyof ApartmentEstiValues, string>> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path[0]
      if (
        (key === 'estiPlaceUin' ||
          key === 'floor' ||
          key === 'estiAvgNightPrice') &&
        issues[key] === undefined
      ) {
        issues[key] = issue.message
      }
    }
    return err(issues)
  }
  const { data } = parsed
  return ok({
    estiPlaceUin: data.estiPlaceUin === '' ? null : data.estiPlaceUin,
    floor: data.floor === '' ? null : Number(data.floor),
    estiAvgNightPrice:
      data.estiAvgNightPrice === ''
        ? null
        : Number(data.estiAvgNightPrice).toFixed(2),
  })
}

/**
 * Writes the ЕСТИ fields of one apartment and returns the names of those that changed (empty when none did: then
 * nothing is written). Null when the apartment is unknown. Run it in the transaction that writes the audit row.
 */
export async function updateApartmentEsti(
  db: StaysDb,
  apartmentId: string,
  values: ApartmentEstiValues,
): Promise<{ readonly changed: readonly ApartmentEstiField[] } | null> {
  const current = (
    await db
      .select({
        estiPlaceUin: apartment.estiPlaceUin,
        floor: apartment.floor,
        estiAvgNightPrice: apartment.estiAvgNightPrice,
      })
      .from(apartment)
      .where(eq(apartment.id, apartmentId))
      .for('update')
  ).at(0)
  if (current === undefined) return null
  const sameMoney = (a: string | null, b: string | null): boolean =>
    a === null || b === null ? a === b : Number(a) === Number(b)
  const changed = APARTMENT_ESTI_FIELDS.filter((field) => {
    switch (field) {
      case 'esti_place_uin':
        return current.estiPlaceUin !== values.estiPlaceUin
      case 'floor':
        return current.floor !== values.floor
      case 'esti_avg_night_price':
        return !sameMoney(current.estiAvgNightPrice, values.estiAvgNightPrice)
    }
  })
  if (changed.length === 0) return { changed }
  await db
    .update(apartment)
    .set({
      estiPlaceUin: values.estiPlaceUin,
      floor: values.floor,
      estiAvgNightPrice: values.estiAvgNightPrice,
    })
    .where(eq(apartment.id, apartmentId))
  return { changed }
}
