// Narrows a stored string to the union its column is checked against (the `oneOf` CHECK in columns.ts), so a repo
// can hand typed values to the model. A value outside the list means the schema and the code drifted apart; the
// error names the column and never the stored value.

/** The value as a member of the list, or null when it is not on it (for a column that is read leniently). */
export function enumOrNull<T extends string>(
  list: readonly T[],
  value: string | null | undefined,
): T | null {
  return list.find((item) => item === value) ?? null
}

/** The value as a member of the list; throws, naming `where` (for example 'stay.channel'), when it is not on it. */
export function readEnum<T extends string>(
  list: readonly T[],
  value: string | null | undefined,
  where: string,
): T {
  const found = enumOrNull(list, value)
  if (found === null) {
    throw new Error(`${where} holds a value the app cannot read`)
  }
  return found
}

/** `readEnum` for a nullable column: null stays null. */
export function readEnumOrNull<T extends string>(
  list: readonly T[],
  value: string | null | undefined,
  where: string,
): T | null {
  return value === null || value === undefined
    ? null
    : readEnum(list, value, where)
}
