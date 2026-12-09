// What every field of a guest's card needs to render: how firmly the guest's citizenship group asks it, its id and
// name, and the message shown under it (an error, a warning to check, or its hint). Built once per render of the card
// (GuestCard.tsx) and handed to the screens of fields.
import type { ReactNode } from 'react'
import type { SelectOption } from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import type { ChangeableField } from './card-change'
import {
  askOf,
  documentStarted,
  effectiveArrival,
  firstCodeByField,
  groupOfCountry,
  isMinorOnArrival,
} from './form-model'
import type {
  CardField,
  CardValues,
  CitizenshipGroup,
  FieldAsk,
  Issue,
} from './form-model'
import { issueMessage } from './messages'
import type { CheckInT } from './messages'

/** A field the group may ask (citizenship is always asked: it decides the group). */
export type AskedField = Exclude<CardField, 'citizenship'>

export interface FieldMessages {
  readonly error: string | undefined
  readonly hint: ReactNode
}

export interface CardFields {
  readonly t: CheckInT
  readonly values: CardValues
  readonly change: (field: ChangeableField, value: string) => void
  readonly countryOptions: ReadonlyArray<SelectOption>
  /** The guest's citizenship group; null until a citizenship is chosen. */
  readonly group: CitizenshipGroup | null
  /** Under age on the arrival day. */
  readonly isMinor: boolean
  readonly ask: (field: AskedField) => FieldAsk
  readonly isRequired: (field: AskedField) => boolean
  /** "Optional" under a field the group asks as optional. */
  readonly optionalHint: (field: AskedField) => string | undefined
  readonly inputId: (field: string) => string
  /** The message under a field: an error, else a warning to check, else `baseHint`. */
  readonly messageProps: (field: string, baseHint?: ReactNode) => FieldMessages
  /** The message props plus the field's id and name. */
  readonly fieldProps: (
    field: string,
    baseHint?: ReactNode,
  ) => FieldMessages & { readonly id: string; readonly name: string }
}

export interface CardFieldsInput {
  readonly t: CheckInT
  readonly form: CheckInFormView
  readonly isLead: boolean
  readonly values: CardValues
  readonly change: (field: ChangeableField, value: string) => void
  readonly countryOptions: ReadonlyArray<SelectOption>
  /** The issues shown now (see shownIssues). */
  readonly errors: readonly Issue[]
  readonly warnings: readonly Issue[]
}

export function cardFieldsOf(input: CardFieldsInput): CardFields {
  const { t, form, values } = input
  const group = groupOfCountry(form.countries, values.citizenship)
  const arrival = effectiveArrival(form.stay.arrivalOn, values)
  const context = {
    isMinor: isMinorOnArrival(values.birthDate, arrival),
    documentStarted: documentStarted(values),
  }
  const ask = (field: AskedField): FieldAsk =>
    group === null ? 'hidden' : askOf(form.rules, group, field, context)
  const errorByField = firstCodeByField(input.errors)
  const warningByField = firstCodeByField(input.warnings)
  const inputId = (field: string) =>
    `guest-${input.isLead ? 'lead' : 'other'}-${field}`

  function messageProps(field: string, baseHint?: ReactNode): FieldMessages {
    const errorCode = errorByField.get(field)
    const warningCode = warningByField.get(field)
    const warning =
      warningCode === undefined
        ? null
        : t('checkHint', { message: issueMessage(t, 'warning', warningCode) })
    return {
      error:
        errorCode === undefined
          ? undefined
          : issueMessage(t, 'error', errorCode),
      hint: warning ?? baseHint,
    }
  }
  return {
    t,
    values,
    change: input.change,
    countryOptions: input.countryOptions,
    group,
    isMinor: context.isMinor,
    ask,
    isRequired: (field) => ask(field) === 'required',
    optionalHint: (field) =>
      ask(field) === 'optional' ? t('hintOptional') : undefined,
    inputId,
    messageProps,
    fieldProps: (field, baseHint) => ({
      ...messageProps(field, baseHint),
      id: inputId(field),
      name: field,
    }),
  }
}
