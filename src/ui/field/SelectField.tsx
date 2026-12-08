// A labelled native <select>: the phone's own picker, which is the most usable on small screens.
import type { SelectHTMLAttributes } from 'react'
import { Icon } from '../icons'
import { useT } from '../locale'
import { uiMessages } from '../messages'
import { FieldError, FieldHint, RequiredMark, useFieldIds } from './field-parts'
import type { FieldText } from './field-parts'

export interface SelectOption {
  readonly value: string
  readonly label: string
}

export interface SelectFieldProps
  extends
    FieldText,
    Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className' | 'children'> {
  readonly options: ReadonlyArray<SelectOption>
  /** A first, empty choice ("Choose…"). On by default; set false when a value is always chosen. */
  readonly placeholder?: string | false
}

export function SelectField({
  label,
  hint,
  error,
  options,
  placeholder,
  id,
  required,
  ...select
}: SelectFieldProps) {
  const t = useT(uiMessages)
  const ids = useFieldIds({ hint, error }, id)
  const emptyLabel =
    placeholder === false ? null : (placeholder ?? t('selectPlaceholder'))
  return (
    <div className="ui-field" data-invalid={error ? true : undefined}>
      <label className="ui-field__label" htmlFor={ids.controlId}>
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      <FieldHint id={ids.hintId}>{hint}</FieldHint>
      <FieldError id={ids.errorId}>{error}</FieldError>
      <span className="ui-select">
        <select
          {...select}
          id={ids.controlId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          className="ui-input ui-select__control"
        >
          {emptyLabel === null ? null : <option value="">{emptyLabel}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <Icon name="chevron" className="ui-select__chevron" />
      </span>
    </div>
  )
}
