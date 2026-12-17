// Add or edit one block. Keep each instruction and its photo together.
// An edit carries the version that populated the form, even after a refresh.
import { useRouter } from '@tanstack/react-router'
import { useContext, useEffect, useRef, useState } from 'react'
import { ArrivalFields } from './ArrivalFields'
import {
  MAX_STEP_LENGTH,
  parseBlockInput,
  isArrivalBlock,
} from '#/modules/guides'
import { MAX_GUIDE_PHOTOS } from '#/modules/media'
import { EditorContext } from './draft'
import { StepFields } from './StepFields'
import { PhotoPicker } from './PhotoPicker'
import type { SubmitEvent } from 'react'
import type { EditableBlockType, GuideBlockContent } from '#/modules/guides'
import {
  CHANGED_ELSEWHERE,
  CHANGED_ELSEWHERE_LOAD_LATEST_MESSAGE,
} from '#/shared/changed-elsewhere'
import { saveBlockFn } from '#/server/admin/guides'
import { Button, Cluster, SelectField, TextAreaField, TextField } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import type { SnapshotRules } from '../-shared/loaded-snapshot'
import { useAdminAction } from '../-shared/use-admin-action'
import {
  useFocusFirstField,
  useLoadedSnapshot,
  useRestart,
} from '../-shared/use-loaded-snapshot'
import {
  blockFromForm,
  formIssues,
  formValuesOf,
  stepDraftsOf,
} from './block-form'
import { BLOCK_TYPE_NAMES, EDITABLE_TYPES, options } from './labels'

interface Props {
  readonly guideId: string
  readonly initialType?: EditableBlockType
  /** The block to edit; null adds a new one at the end. */
  readonly blockId: string | null
  readonly block: GuideBlockContent | null
  /** The block's `updatedAt` as this page loaded it (null for a new block); the server refuses the edit if it moved on. */
  readonly loadedUpdatedAt: string | null
  readonly onDone: () => void
}

const REFUSALS: Readonly<Partial<Record<string, string>>> = {
  not_found: 'This block or guide no longer exists.',
  arrival_scope:
    'Check the category, apartment and visibility under Details. Arrival details need a shared Entrance guide shown before check-in. Door directions need an apartment Entrance guide.',
  arrival_exists: 'This guide already has directions. Edit the existing block.',
  photo_unavailable: 'This photo is no longer available. Choose it again.',
  too_many_photos: 'Use up to ' + MAX_GUIDE_PHOTOS + ' photos in one guide.',
  too_many_blocks: 'This guide has as many blocks as it can hold.',
  [CHANGED_ELSEWHERE]: CHANGED_ELSEWHERE_LOAD_LATEST_MESSAGE,
}

function TypeFields({
  type,
  values,
  issues,
}: {
  readonly type: EditableBlockType
  readonly values: Readonly<Partial<Record<string, string>>>
  readonly issues: Readonly<Partial<Record<string, string>>>
}) {
  const pair = (
    name: 'body' | 'items',
    label: string,
    hint: string,
    rows: number,
  ) => (
    <div className="guides-pair">
      <TextAreaField
        label={`${label} (English)`}
        hint={hint}
        name={`${name}En`}
        lang="en"
        rows={rows}
        defaultValue={values[`${name}En`] ?? ''}
        error={issues[`${name}En`]}
      />
      <TextAreaField
        label={`${label} (Bulgarian)`}
        hint="Leave blank to show the English text."
        name={`${name}Bg`}
        lang="bg"
        rows={rows}
        defaultValue={values[`${name}Bg`] ?? ''}
      />
    </div>
  )
  const labelPair = (hint: string) => (
    <div className="guides-pair">
      <TextField
        label="Label (English)"
        hint={hint}
        name="labelEn"
        lang="en"
        maxLength={80}
        defaultValue={values.labelEn ?? ''}
        error={issues.labelEn}
      />
      <TextField
        label="Label (Bulgarian)"
        name="labelBg"
        lang="bg"
        maxLength={80}
        defaultValue={values.labelBg ?? ''}
      />
    </div>
  )
  switch (type) {
    case 'arrival':
    case 'door':
      return <ArrivalFields type={type} values={values} issues={issues} />
    case 'text':
      return pair(
        'body',
        'Text',
        'Plain text. A blank line starts a new paragraph.',
        6,
      )
    case 'photo':
    case 'steps':
      return null
    case 'checklist':
      return pair(
        'items',
        'Items',
        'One item per line, e.g. what to do before leaving.',
        6,
      )
    case 'info_card':
      return (
        <>
          {labelPair('For example, “Taxi number”.')}
          <TextField
            label="Value"
            hint="What the guest copies with one tap."
            name="value"
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            defaultValue={values.value ?? ''}
            error={issues.value}
          />
        </>
      )
    case 'link_button':
      return (
        <>
          {labelPair('Like "Open in Maps".')}
          <TextField
            label="Address"
            hint="https://… (a maps link works on every phone), tel:+359… or geo:42.69,23.32."
            name="url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            defaultValue={values.url ?? ''}
            error={issues.url}
          />
        </>
      )
  }
}

interface Loaded {
  readonly block: GuideBlockContent | null
  readonly updatedAt: string | null
}

/** Only an edit of the block's content changes its `updatedAt`; a move keeps it. */
const RULES: SnapshotRules<Loaded> = {
  versionOf: (loaded) => loaded.updatedAt,
  isSameContent: (a, b) => JSON.stringify(a.block) === JSON.stringify(b.block),
}

export function BlockForm(props: Props) {
  const { generation, restart } = useRestart()
  return (
    <BlockFields
      key={generation}
      {...props}
      onLoadLatest={restart}
      isRestarted={generation > 0}
    />
  )
}

function BlockFields({
  guideId,
  initialType,
  blockId,
  block: currentBlock,
  loadedUpdatedAt: currentUpdatedAt,
  onDone,
  onLoadLatest,
  isRestarted,
}: Props & {
  readonly onLoadLatest: () => Promise<void>
  readonly isRestarted: boolean
}) {
  const router = useRouter()
  const formRef = useRef<HTMLFormElement>(null)
  useFocusFirstField(formRef, isRestarted)
  const { isBusy, line, run, clear } = useAdminAction()
  const { loaded } = useLoadedSnapshot(
    { block: currentBlock, updatedAt: currentUpdatedAt },
    RULES,
  )
  const { block } = loaded
  const editor = useContext(EditorContext)
  const displayDraft = editor?.displayDraft
  const [type, setType] = useState<EditableBlockType>(
    block?.type ?? initialType ?? 'text',
  )
  const [values, setValues] = useState<
    Readonly<Partial<Record<string, string>>>
  >(() => formValuesOf(block))
  const [steps, setSteps] = useState(() => stepDraftsOf(block))
  const [uploading, setUploading] = useState(false)
  const disabled = isBusy || uploading
  useEffect(() => {
    const value = blockFromForm(type, (name) => values[name] ?? '', steps)
    const candidate = parseBlockInput(value)
    displayDraft?.({
      id: blockId,
      content: candidate.ok ? candidate.value : null,
    })
  }, [displayDraft, type, values, steps, blockId])
  useEffect(() => () => displayDraft?.(null), [displayDraft])
  const [issues, setIssues] = useState<
    Readonly<Partial<Record<string, string>>>
  >({})
  const mediaId = values.mediaId || null
  function patch(name: string, value: string) {
    setValues((previous) => ({ ...previous, [name]: value }))
    setIssues({})
    clear()
  }
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (disabled) return
    if (type === 'photo' && !mediaId) {
      setIssues({ mediaId: 'Choose a photo first.' })
      return
    }
    const form = new FormData(event.currentTarget)
    const value = blockFromForm(
      type,
      (name) => String(form.get(name) ?? values[name] ?? ''),
      steps,
    )
    void run(async () => {
      const saved = await saveBlockFn({
        data: {
          guideId,
          blockId,
          block: value,
          loadedUpdatedAt: loaded.updatedAt ?? undefined,
        },
      })
      if (!saved.ok) {
        setIssues(formIssues(type, saved.issues))
        return {
          tone: 'danger',
          text:
            REFUSALS[saved.kind] ??
            'Nothing was saved. Check the marked fields.',
          loadLatest: saved.kind === CHANGED_ELSEWHERE,
        }
      }
      setIssues({})
      await router.invalidate()
      onDone()
      return { tone: 'success', text: 'Block saved.' }
    })
  }
  return (
    <form
      ref={formRef}
      className="ui-stack ui-gap-md guides-block-form"
      aria-label={blockId === null ? 'New block' : 'Edit block'}
      onSubmit={submit}
      onChange={(event) => {
        const field = event.target
        if (
          (field instanceof HTMLInputElement ||
            field instanceof HTMLTextAreaElement) &&
          field.name &&
          field.type !== 'file'
        )
          patch(field.name, field.value)
        else clear()
      }}
      noValidate
    >
      <fieldset
        disabled={isBusy}
        className="guides-block-fields ui-stack ui-gap-md"
      >
        <SelectField
          disabled={disabled}
          label="Block type"
          name="type"
          options={options(
            BLOCK_TYPE_NAMES,
            EDITABLE_TYPES.filter(
              (t) =>
                !isArrivalBlock(t) ||
                block?.type === t ||
                (t === editor?.arrival &&
                  (!editor.featuredBlock || editor.featuredBlock === blockId)),
            ),
          )}
          placeholder={false}
          value={type}
          onChange={(event) => {
            const next = EDITABLE_TYPES.find((t) => t === event.target.value)
            if (next) setType(next)
            setIssues({})
          }}
        />
        {type === 'photo' ? (
          <>
            <PhotoPicker
              guideId={guideId}
              mediaId={mediaId}
              disabled={disabled}
              onBusy={setUploading}
              onChange={(id) => patch('mediaId', id ?? '')}
            />
            {issues.mediaId ? (
              <p role="alert" className="guides-form-error">
                {issues.mediaId}
              </p>
            ) : null}
            <div className="guides-pair">
              <TextAreaField
                name="captionEn"
                label="Caption (English)"
                rows={2}
                lang="en"
                maxLength={MAX_STEP_LENGTH}
                defaultValue={values.captionEn ?? ''}
                error={issues.captionEn}
              />
              <TextAreaField
                name="captionBg"
                label="Caption (Bulgarian)"
                rows={2}
                lang="bg"
                maxLength={MAX_STEP_LENGTH}
                defaultValue={values.captionBg ?? ''}
              />
            </div>
            <p className="guides-hint">
              Captions are optional. A short description helps guests who use a
              screen reader.
            </p>
          </>
        ) : type === 'steps' ? (
          <StepFields
            guideId={guideId}
            steps={steps}
            disabled={disabled}
            onBusy={setUploading}
            error={issues.stepsEn}
            change={(next) => {
              setSteps(next)
              setIssues({})
              clear()
            }}
          />
        ) : (
          <TypeFields key={type} type={type} values={values} issues={issues} />
        )}
      </fieldset>
      {editor?.published ? (
        <p className="guides-hint">
          Saving updates the published guide immediately.
        </p>
      ) : null}
      <Cluster gap="xs">
        <Button
          type="submit"
          variant="primary"
          isLoading={isBusy}
          disabled={uploading}
        >
          {blockId === null ? 'Add block' : 'Save block'}
        </Button>
        <Button
          className="guides-mobile-only"
          variant="secondary"
          icon="view"
          onClick={editor?.showPreview}
        >
          Preview
        </Button>
        <Button variant="quiet" onClick={onDone} disabled={isBusy}>
          Cancel
        </Button>
      </Cluster>
      <ActionStatus line={line} onLoadLatest={onLoadLatest} />
    </form>
  )
}
