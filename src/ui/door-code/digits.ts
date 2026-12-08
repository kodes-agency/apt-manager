// How a door code is shown and read out. Pure, so the grouping rule is unit-tested.

const GROUP = 3

/**
 * Splits a code into groups of three for reading, never leaving a single digit on its own:
 * '482915' → ['482', '915'], '4815' → ['48', '15'], '4829153' → ['482', '91', '53'].
 * Spaces in the input are ignored.
 */
export function groupDigits(code: string): ReadonlyArray<string> {
  const compact = code.replace(/\s+/g, '')
  if (compact.length <= GROUP) return compact ? [compact] : []
  const remainder = compact.length % GROUP
  const headLength = remainder === 1 ? compact.length - 4 : compact.length
  const head = compact.slice(0, headLength)
  const groups = Array.from(
    { length: Math.ceil(head.length / GROUP) },
    (_, index) => head.slice(index * GROUP, index * GROUP + GROUP),
  )
  if (remainder !== 1) return groups
  const tail = compact.slice(headLength)
  return [...groups, tail.slice(0, 2), tail.slice(2)]
}

/**
 * The code as a screen reader should say it: each digit on its own, a pause between groups.
 * '482915' → '4 8 2, 9 1 5'.
 */
export function spellDigits(code: string): string {
  return groupDigits(code)
    .map((group) => group.split('').join(' '))
    .join(', ')
}
