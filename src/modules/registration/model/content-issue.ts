// What blocks one ЕСТИ row, and the date format of the CSV. Shared by the content builder and its parts.

export type ContentIssueKind =
  | 'missing_field'
  | 'too_long'
  | 'invalid_value'
  | 'invalid_dates'
  | 'times_not_set'
  | 'price_missing'
  | 'place_uin_missing'

/** Names the field, never its value: values are personal data and issues end up in the admin and logs. */
export interface ContentIssue {
  readonly kind: ContentIssueKind
  readonly field?: string
}

export function contentIssue(
  kind: ContentIssueKind,
  field?: string,
): ContentIssue {
  return field === undefined ? { kind } : { kind, field }
}

/** 'YYYY-MM-DD' (already checked with isCalendarDay) to the CSV's 'DD.MM.YYYY'. */
export function formatDay(day: string): string {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
}
