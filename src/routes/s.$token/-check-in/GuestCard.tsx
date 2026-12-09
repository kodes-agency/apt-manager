// One guest's card. Citizenship comes first and decides which fields are asked (the table is in the server's form
// view). Each field is saved on the server as the guest leaves it (a draft); "Save guest" confirms the guest when
// the server's rules pass. `suggestions` is the seam for the document scanner: values to check, never saved as final.
// The card shows one short screen at a time (card-parts.ts): about the guest, then the document; after a scan, a
// list of what was read. It is still one form with one set of values, so nothing is lost between screens.
//
// The card's state and actions are in use-guest-card.ts, what each field needs in card-fields.ts, and the screens in
// CardAboutFields.tsx, CardDocumentFields.tsx, CardReview.tsx; the foot is CardIssueSummary.tsx and CardActions.tsx.
import { Notice, Stack, useLocale, useT } from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import { CardAboutFields } from './CardAboutFields'
import { CardActions } from './CardActions'
import { CardDocumentFields } from './CardDocumentFields'
import { CardIssueSummary } from './CardIssueSummary'
import { CardReview } from './CardReview'
import { cardFieldsOf } from './card-fields'
import type { CardFields } from './card-fields'
import { partOfField } from './card-parts'
import type { CardView } from './card-parts'
import type { CardValues } from './form-model'
import { checkInMessages } from './messages'
import type { CheckInT } from './messages'
import type { ScanSuggestions } from './scanner'
import { ScanPanel } from './scanner/ScanPanel'
import { useCountryOptions } from './use-country-options'
import { useGuestCard } from './use-guest-card'

export interface GuestCardProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly isLead: boolean
  /** The id of the draft on the server, when this card continues one. */
  readonly guestId: string | null
  /** The draft's saved values (a reload or a return through the link). */
  readonly initial?: CardValues
  /** Values from a document scan, to check (slice S5). */
  readonly suggestions?: ScanSuggestions
  readonly onConfirmed: () => void
  readonly onCancel?: () => void
  readonly onUnavailable: () => void
}

function titleOf(t: CheckInT, view: CardView, isLead: boolean): string {
  if (view === 'review') return t('partReview')
  if (view === 'document') return t('partDocument')
  return isLead ? t('partAbout') : t('partAboutOther')
}

/** The hint under the name fields: the script the group's names are written in. */
function nameHintOf(form: CheckInFormView, fields: CardFields) {
  if (fields.group === null) return undefined
  return form.rules[fields.group].nameScript === 'cyrillic'
    ? fields.t('hintCyrillic')
    : fields.t('hintLatin')
}

export function GuestCard(props: GuestCardProps) {
  const { form, isLead, suggestions, onCancel } = props
  const t = useT(checkInMessages)
  const locale = useLocale()
  const card = useGuestCard(props)
  const countryOptions = useCountryOptions(form.countries, locale)
  const { values, view, setView, scans } = card
  const fields = cardFieldsOf({
    t,
    form,
    isLead,
    values,
    change: card.change,
    countryOptions,
    errors: card.errors,
    warnings: card.warnings,
  })
  const countryName = (code: string) =>
    countryOptions.find((option) => option.value === code)?.label ?? code

  /** From "about" to the next screen: the document, or back to the list when the card came from a scan. */
  function continueFromAbout() {
    if (fields.group === null) {
      document.getElementById(fields.inputId('citizenship'))?.focus()
      return
    }
    // No save here: leaving the last field for this button already saved the draft.
    setView(scans > 0 ? 'review' : 'document')
  }
  const listed = [...new Set(card.errors.map((issue) => issue.field))]

  return (
    <form
      noValidate
      onSubmit={(event) => void card.submit(event)}
      onBlur={(event) =>
        card.leave((event.target as HTMLElement).getAttribute('name') ?? '')
      }
      aria-label={isLead ? t('leadTitle') : t('newGuestTitle')}
    >
      <Stack gap="lg">
        {suggestions === undefined ? null : (
          <Notice tone="info">{t('scanSuggested')}</Notice>
        )}
        {form.scanEnabled ? (
          // Kept mounted on every screen (a scan in progress must not be cut off); not shown beside the document.
          <div hidden={view === 'document'}>
            <ScanPanel today={form.today} onFill={card.applyScan} />
          </div>
        ) : null}
        <div ref={card.titleRef} tabIndex={-1} className="check-in-part">
          {titleOf(t, view, isLead)}
        </div>
        {view === 'review' ? (
          <CardReview
            t={t}
            values={values}
            isLead={isLead}
            isAsked={(field) => fields.ask(field) !== 'hidden'}
            countryName={countryName}
            onEdit={setView}
          />
        ) : null}
        {view === 'about' ? (
          <CardAboutFields
            fields={fields}
            today={form.today}
            nameHint={nameHintOf(form, fields)}
          />
        ) : null}
        {view === 'document' && fields.group !== null ? (
          <CardDocumentFields
            fields={fields}
            form={form}
            isLead={isLead}
            onIssueDateNotPrinted={card.markIssueDateNotPrinted}
          />
        ) : null}
        <div ref={card.summaryRef} tabIndex={-1} className="check-in-summary">
          {card.attempted && listed.length > 0 ? (
            <CardIssueSummary
              t={t}
              listed={listed}
              inputId={fields.inputId}
              onShow={(field) =>
                card.showField(fields.inputId(field), partOfField(field))
              }
            />
          ) : null}
        </div>
        <CardActions
          t={t}
          view={view}
          saverState={card.saverState}
          isConfirming={card.isConfirming}
          onBack={() => setView(scans > 0 ? 'review' : 'about')}
          onContinue={continueFromAbout}
          onCancel={onCancel}
        />
      </Stack>
    </form>
  )
}
