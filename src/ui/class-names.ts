/** Joins class names, skipping empty ones: cx('ui-button', isWide && 'ui-button--wide'). */
export function cx(
  ...names: ReadonlyArray<string | false | null | undefined>
): string {
  return names.filter(Boolean).join(' ')
}
