// One checkbox with its label beside it ("I accept the house rules").
import type { InputHTMLAttributes, Ref } from 'react'
import { FieldError, FieldHint, RequiredMark, useFieldIds } from './field-parts'
import type { FieldText } from './field-parts'

export interface CheckboxFieldProps
  extends
    FieldText,
    Omit<
      InputHTMLAttributes<HTMLInputElement>,
      'className' | 'children' | 'type'
    > {
  /** The box itself, so a page can move focus to it (React 19 passes `ref` as a prop). */
  readonly ref?: Ref<HTMLInputElement>
}

export function CheckboxField({
  label,
  hint,
  error,
  id,
  required,
  ...input
}: CheckboxFieldProps) {
  const ids = useFieldIds({ hint, error }, id)
  return (
    <div className="ui-check" data-invalid={error ? true : undefined}>
      <input
        {...input}
        id={ids.controlId}
        type="checkbox"
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        className="ui-check__box"
      />
      <div className="ui-check__text">
        <label className="ui-field__label" htmlFor={ids.controlId}>
          {label}
          {required ? <RequiredMark /> : null}
        </label>
        <FieldHint id={ids.hintId}>{hint}</FieldHint>
        <FieldError id={ids.errorId}>{error}</FieldError>
      </div>
    </div>
  )
}
