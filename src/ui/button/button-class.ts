// Button looks, shared by <Button>, <LinkButton> and router links: <Link className={buttonClassName(...)}>.
import { cx } from '../class-names'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonLook {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  /** Full width on phones only; natural width from 30rem up. */
  readonly isWide?: boolean
}

export function buttonClassName({
  variant = 'secondary',
  size = 'md',
  isWide = false,
}: ButtonLook = {}): string {
  return cx(
    'ui-button',
    `ui-button--${variant}`,
    `ui-button--${size}`,
    isWide && 'ui-button--wide',
  )
}
