// Handwritten Beds24 API V2 replies for POST /bookings writing the GUESTLINK info item, written from
// docs/research/beds24-api.md section 5: "The response is an array in request order:
// `{success, new, modified, errors, warnings, info}`. The new info item id is in `new`." The shape *inside* `new`
// and `modified` is not documented. Not recorded from the real account: replace after P0.2 step 9.

/** Adding the item: the new id comes back inside `new`. */
export function createdReply(
  infoItemId: number,
  url: string,
): ReadonlyArray<unknown> {
  return [
    {
      success: true,
      // guessed: `new` holds the new sub-items as `{ infoItems: [{ id, code, text }] }`
      new: { infoItems: [{ id: infoItemId, code: 'GUESTLINK', text: url }] },
      errors: [], // guessed: empty arrays rather than missing keys
      warnings: [],
      info: [],
    },
  ]
}

/**
 * Adding the item when `new` does not carry the id in the shape we guessed (the adapter then reads the booking
 * back to find it).
 */
export const createdReplyWithoutId: ReadonlyArray<unknown> = [
  {
    success: true,
    new: { id: 81000001 }, // guessed: an alternative shape (the booking id only)
    errors: [],
    warnings: [],
    info: [],
  },
]

/** Updating the item by id. */
export function updatedReply(
  infoItemId: number,
  url: string,
): ReadonlyArray<unknown> {
  return [
    {
      success: true,
      // guessed: `modified` mirrors `new`
      modified: {
        infoItems: [{ id: infoItemId, code: 'GUESTLINK', text: url }],
      },
      errors: [],
      warnings: [],
      info: [],
    },
  ]
}

/** Beds24 refused the write (e.g. the info item id no longer exists, or the token lacks the write scope). */
export const refusedReply: ReadonlyArray<unknown> = [
  {
    success: false,
    errors: [
      // guessed: error entry shape; vendor text, must never reach our errors
      { action: 'modify infoItem', field: 'id', message: 'not found' },
    ],
    warnings: [],
    info: [],
  },
]
