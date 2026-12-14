// The design system ("a printed welcome book", decision 48). Import from '#/ui'; the styles load once for the
// whole app from src/routes/__root.tsx.
export { PageShell } from './shell/PageShell'
export type { PageShellProps, ShellVariant } from './shell/PageShell'
export { LanguageSwitch } from './shell/LanguageSwitch'
export type { LanguageSwitchProps } from './shell/LanguageSwitch'

export { Heading } from './text/Heading'
export type { HeadingLevel, HeadingProps, HeadingSize } from './text/Heading'
export { Kicker, Lede, Prose, Text, VisuallyHidden } from './text/Text'
export type { TextProps, TextSize, TextTone } from './text/Text'
export { Cluster, Stack } from './layout/Stack'
export type { ClusterProps, Space, StackProps } from './layout/Stack'

export { Button } from './button/Button'
export type { ButtonProps } from './button/Button'
export { LinkButton } from './button/LinkButton'
export type { LinkButtonProps } from './button/LinkButton'
export { buttonClassName } from './button/button-class'
export type {
  ButtonLook,
  ButtonSize,
  ButtonVariant,
} from './button/button-class'

export { DateField, TextField } from './field/TextField'
export type {
  DateFieldProps,
  FieldWidth,
  TextFieldProps,
} from './field/TextField'
export { TextAreaField } from './field/TextAreaField'
export type { TextAreaFieldProps } from './field/TextAreaField'
export { SelectField } from './field/SelectField'
export type { SelectFieldProps, SelectOption } from './field/SelectField'
export { CheckboxField } from './field/CheckboxField'
export type { CheckboxFieldProps } from './field/CheckboxField'
export { RadioGroup } from './field/RadioGroup'
export type { RadioGroupProps, RadioOption } from './field/RadioGroup'

export { Notice } from './notice/Notice'
export type { NoticeAnnounce, NoticeProps, NoticeTone } from './notice/Notice'
export { Card } from './card/Card'
export type { CardPadding, CardProps, CardTone } from './card/Card'
export { FactList } from './facts/FactList'
export type { Fact, FactLayout, FactListProps } from './facts/FactList'
export { StatusPill } from './status/StatusPill'
export type {
  StatusKind,
  StatusPillProps,
  StatusTone,
} from './status/StatusPill'
export { Stepper } from './stepper/Stepper'
export type { Step, StepperProps } from './stepper/Stepper'
export { EmptyState } from './empty/EmptyState'
export type { EmptyStateProps } from './empty/EmptyState'
export { Dialog } from './dialog/Dialog'
export type { DialogProps } from './dialog/Dialog'
export { DoorCode } from './door-code/DoorCode'
export type { DoorCodeProps } from './door-code/DoorCode'
export { groupDigits, spellDigits } from './door-code/digits'
export { DataTable } from './table/DataTable'
export type { Column, DataTableProps } from './table/DataTable'
export { LoadingText, Skeleton } from './loading/Loading'
export type { SkeletonProps } from './loading/Loading'
export { RuleSign } from './rules/RuleSign'
export type {
  RuleSignKind,
  RuleSignName,
  RuleSignProps,
} from './rules/RuleSign'
export { RuleList } from './rules/RuleList'
export type { Rule, RuleListProps } from './rules/RuleList'
export { Icon } from './icons'
export type { IconName } from './icons'

export { LocaleProvider, useLocale, useT } from './locale'
export {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_NAMES,
  LOCALE_TAGS,
  catalogueProblems,
  defineCatalogue,
  isLocale,
  pickLocale,
  translator,
} from './i18n'
export type { Catalogue, Locale, Messages, Translate } from './i18n'
export { formatDay, formatSofiaDateTime } from './format'
export type { DayFormatOptions } from './format'
export { cx } from './class-names'
