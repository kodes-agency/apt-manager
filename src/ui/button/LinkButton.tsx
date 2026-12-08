// A link that looks like a button: for going somewhere (a page, a phone number, a download), not for doing
// something. For router links use buttonClassName() on TanStack's <Link> instead.
import type { AnchorHTMLAttributes, ReactNode } from 'react'
import { cx } from '../class-names'
import { Icon } from '../icons'
import type { IconName } from '../icons'
import { buttonClassName } from './button-class'
import type { ButtonLook } from './button-class'

export interface LinkButtonProps
  extends
    ButtonLook,
    Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'className' | 'children'> {
  readonly href: string
  readonly icon?: IconName
  readonly className?: string
  readonly children: ReactNode
}

export function LinkButton({
  variant,
  size,
  isWide,
  icon,
  className,
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <a
      {...rest}
      className={cx(buttonClassName({ variant, size, isWide }), className)}
    >
      <span className="ui-button__label">
        {icon ? <Icon name={icon} /> : null}
        {children}
      </span>
    </a>
  )
}
