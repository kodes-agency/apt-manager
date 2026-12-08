// A button. While `isLoading`, it keeps its width and label (for screen readers too), shows a spinner, announces
// that it is working, and ignores presses without losing focus (aria-disabled rather than disabled).
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react'
import { cx } from '../class-names'
import { Icon } from '../icons'
import type { IconName } from '../icons'
import { useT } from '../locale'
import { uiMessages } from '../messages'
import { buttonClassName } from './button-class'
import type { ButtonLook } from './button-class'

export interface ButtonProps
  extends
    ButtonLook,
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> {
  readonly isLoading?: boolean
  readonly icon?: IconName
  readonly className?: string
  readonly children: ReactNode
}

export function Button({
  variant,
  size,
  isWide,
  isLoading = false,
  icon,
  className,
  type = 'button',
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const t = useT(uiMessages)
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (isLoading) {
      event.preventDefault()
      return
    }
    onClick?.(event)
  }
  return (
    <button
      {...rest}
      type={type}
      className={cx(buttonClassName({ variant, size, isWide }), className)}
      aria-disabled={isLoading || undefined}
      aria-busy={isLoading || undefined}
      data-loading={isLoading || undefined}
      onClick={handleClick}
    >
      <span className="ui-button__label">
        {icon ? <Icon name={icon} /> : null}
        {children}
      </span>
      {isLoading ? (
        <>
          <span className="ui-button__spinner" aria-hidden="true" />
          <span className="ui-visually-hidden">{t('working')}</span>
        </>
      ) : null}
    </button>
  )
}
