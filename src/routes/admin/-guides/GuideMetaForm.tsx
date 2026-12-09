// A guide's own fields: the title in both languages, the category, the apartment (or shared), when guests see it and
// its place in the list. Used for a new guide (list page) and in the editor.
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { GUIDE_CATEGORIES } from '#/modules/guides'
import {
  CHANGED_ELSEWHERE,
  CHANGED_ELSEWHERE_MESSAGE,
} from '#/shared/changed-elsewhere'
import { saveGuideFn } from '#/server/admin/guides'
import type { ApartmentOption } from '#/server/admin/access-points-work'
import type { GuideEditorView } from '#/server/admin/guides-work'
import { Button, Cluster, SelectField, TextField } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'
import {
  CATEGORY_NAMES,
  VISIBILITY_HINTS,
  VISIBILITY_NAMES,
  options,
} from './labels'

type Guide = GuideEditorView['guide']

interface Props {
  readonly guide: Guide | null
  readonly apartments: readonly ApartmentOption[]
  readonly onSaved?: (id: string) => void | Promise<void>
  readonly onCancel?: () => void
}

const REFUSALS: Readonly<Partial<Record<string, string>>> = {
  unknown_apartment: 'That apartment is not known.',
  not_found: 'This guide no longer exists.',
  [CHANGED_ELSEWHERE]: CHANGED_ELSEWHERE_MESSAGE,
  busy: 'Another save of the guidebook is still running. Nothing was saved: try again in a moment.',
}

/** The typed order; not a number becomes -1, which the server refuses with a message on the field. */
function orderOf(typed: string): number {
  const value = Number(typed.trim() || '0')
  return Number.isFinite(value) ? value : -1
}

export function GuideMetaForm({ guide, apartments, onSaved, onCancel }: Props) {
  const router = useRouter()
  const { isBusy, line, run, clear } = useAdminAction()
  const [issues, setIssues] = useState<Readonly<Record<string, string>>>({})
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const text = (name: string) => String(data.get(name) ?? '')
    const values = {
      title: { en: text('titleEn'), bg: text('titleBg') },
      category: text('category'),
      apartmentId: text('apartmentId') === '' ? null : text('apartmentId'),
      visibility: text('visibility'),
      sortOrder: orderOf(text('sortOrder')),
    }
    void run(async () => {
      const saved = await saveGuideFn({
        data: {
          guideId: guide?.id ?? null,
          values,
          loadedUpdatedAt: guide?.updatedAt,
        },
      })
      if (!saved.ok) {
        setIssues(saved.issues)
        return {
          tone: 'danger',
          text:
            REFUSALS[saved.kind] ??
            'Nothing was saved. Check the marked fields.',
        }
      }
      setIssues({})
      await router.invalidate()
      await onSaved?.(saved.id)
      return {
        tone: 'success',
        text: saved.changed ? 'Saved.' : 'Nothing had changed.',
      }
    })
  }
  return (
    <form
      className="ui-stack ui-gap-md"
      aria-label={guide === null ? 'New guide' : 'Guide details'}
      onSubmit={submit}
      onChange={clear}
      noValidate
    >
      <div className="ops-grid-2">
        <TextField
          label="Title (English)"
          hint="The guide's address is made from it."
          name="titleEn"
          lang="en"
          defaultValue={guide?.title.en ?? ''}
          maxLength={120}
          error={issues.title}
          required
        />
        <TextField
          label="Title (Bulgarian)"
          hint="Leave empty to show the English title."
          name="titleBg"
          lang="bg"
          defaultValue={guide?.title.bg ?? ''}
          maxLength={120}
        />
      </div>
      <div className="ops-grid-2">
        <SelectField
          label="Category"
          name="category"
          options={options(CATEGORY_NAMES, GUIDE_CATEGORIES)}
          placeholder={false}
          defaultValue={guide?.category ?? 'area'}
          error={issues.category}
        />
        <SelectField
          label="Apartment"
          name="apartmentId"
          options={apartments.map((a) => ({
            value: a.id,
            label: `Apartment ${a.code} only`,
          }))}
          placeholder="Shared by both apartments"
          defaultValue={guide?.apartmentId ?? ''}
          error={issues.apartmentId}
        />
      </div>
      <div className="ops-grid-2">
        <SelectField
          label="Guests see it"
          hint={`${VISIBILITY_HINTS.before_check_in} ${VISIBILITY_HINTS.after_check_in}`}
          name="visibility"
          options={options(VISIBILITY_NAMES, [
            'before_check_in',
            'after_check_in',
          ])}
          placeholder={false}
          defaultValue={guide?.visibility ?? 'after_check_in'}
          error={issues.visibility}
        />
        <TextField
          label="Order in the list"
          hint="Lower numbers come first within a category."
          name="sortOrder"
          inputMode="numeric"
          width="short"
          defaultValue={String(guide?.sortOrder ?? 0)}
          error={issues.sortOrder}
        />
      </div>
      <Cluster>
        <Button type="submit" variant="primary" isLoading={isBusy}>
          {guide === null ? 'Create guide' : 'Save details'}
        </Button>
        {onCancel ? (
          <Button variant="quiet" onClick={onCancel} disabled={isBusy}>
            Cancel
          </Button>
        ) : null}
      </Cluster>
      <ActionStatus line={line} />
    </form>
  )
}
