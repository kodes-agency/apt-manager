// A choice of one, as a fieldset of large tappable options. Controlled (value + onChange) or not (defaultValue).
// The fieldset is the radiogroup, named by its legend; an error marks the group, since ARIA has no aria-invalid on a
// single radio.
import { useId } from 'react'
import type { ReactNode } from 'react'
import { cx } from '../class-names'
import { FieldError, FieldHint, RequiredMark, useFieldIds } from './field-parts'
import type { FieldText } from './field-parts'

export interface RadioOption {
  readonly value: string
  readonly label: ReactNode
  readonly hint?: ReactNode
}

export interface RadioGroupProps extends FieldText {
  /** Given to the first radio, so a link to the field (an error summary) can focus it. */
  readonly id?: string
  readonly name: string
  readonly options: ReadonlyArray<RadioOption>
  readonly value?: string
  readonly defaultValue?: string
  readonly onChange?: (value: string) => void
  readonly required?: boolean
  readonly disabled?: boolean
  /** `row` puts short options side by side when they fit. */
  readonly layout?: 'stack' | 'row'
}

export function RadioGroup({
  label,
  hint,
  error,
  id,
  name,
  options,
  value,
  defaultValue,
  onChange,
  required,
  disabled,
  layout = 'stack',
}: RadioGroupProps) {
  const ids = useFieldIds({ hint, error })
  const optionBase = useId()
  const legendId = `${optionBase}legend`
  return (
    <fieldset
      className="ui-choice"
      role="radiogroup"
      aria-labelledby={legendId}
      aria-describedby={ids.describedBy}
      aria-invalid={error ? true : undefined}
      data-invalid={error ? true : undefined}
      disabled={disabled}
    >
      <legend id={legendId} className="ui-field__label">
        {label}
        {required ? <RequiredMark /> : null}
      </legend>
      <FieldHint id={ids.hintId}>{hint}</FieldHint>
      <FieldError id={ids.errorId}>{error}</FieldError>
      <div
        className={cx('ui-choice__options', `ui-choice__options--${layout}`)}
      >
        {options.map((option, index) => {
          const optionId =
            index === 0 && id !== undefined ? id : `${optionBase}${index}`
          const optionHintId = option.hint ? `${optionId}hint` : undefined
          return (
            <div className="ui-choice__option" key={option.value}>
              <input
                id={optionId}
                className="ui-choice__radio"
                type="radio"
                name={name}
                value={option.value}
                required={required}
                aria-describedby={optionHintId}
                {...(value === undefined
                  ? { defaultChecked: option.value === defaultValue }
                  : { checked: option.value === value })}
                onChange={() => onChange?.(option.value)}
              />
              <label className="ui-choice__label" htmlFor={optionId}>
                {option.label}
              </label>
              {option.hint ? (
                <p id={optionHintId} className="ui-choice__hint">
                  {option.hint}
                </p>
              ) : null}
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}
