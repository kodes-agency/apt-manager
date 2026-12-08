// A labelled multi-line text box (house rules, access instructions). Every native textarea attribute passes through.
import type { TextareaHTMLAttributes } from 'react'
import { FieldError, FieldHint, RequiredMark, useFieldIds } from './field-parts'
import type { FieldText } from './field-parts'

export interface TextAreaFieldProps
  extends
    FieldText,
    Omit<
      TextareaHTMLAttributes<HTMLTextAreaElement>,
      'className' | 'children'
    > {}

export function TextAreaField({
  label,
  hint,
  error,
  id,
  required,
  rows = 5,
  ...area
}: TextAreaFieldProps) {
  const ids = useFieldIds({ hint, error }, id)
  return (
    <div className="ui-field" data-invalid={error ? true : undefined}>
      <label className="ui-field__label" htmlFor={ids.controlId}>
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      <FieldHint id={ids.hintId}>{hint}</FieldHint>
      <FieldError id={ids.errorId}>{error}</FieldError>
      <textarea
        {...area}
        id={ids.controlId}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        className="ui-input ui-textarea"
      />
    </div>
  )
}
