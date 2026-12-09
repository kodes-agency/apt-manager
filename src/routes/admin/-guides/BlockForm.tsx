// Add or edit one block. A new block starts with its type; the fields follow the type. Steps and checklist items are
// typed one per line in each language. No photo or video yet: they come with the media module. An edit sends the
// block's `updatedAt` its inputs were filled from, not the page's newest one (use-loaded-snapshot.ts).
import { useRouter } from '@tanstack/react-router'
import { useRef, useState } from 'react'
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
import { blockFromForm, formIssues, formValuesOf } from './block-form'
import { BLOCK_TYPE_NAMES, EDITABLE_TYPES, options } from './labels'

interface Props {
  readonly guideId: string
  /** The block to edit; null adds a new one at the end. */
  readonly blockId: string | null
  readonly block: GuideBlockContent | null
  /** The block's `updatedAt` as this page loaded it (null for a new block); the server refuses the edit if it moved on. */
  readonly loadedUpdatedAt: string | null
  readonly onDone: () => void
}

const REFUSALS: Readonly<Partial<Record<string, string>>> = {
  not_found: 'This block or guide no longer exists.',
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
    name: 'body' | 'steps' | 'items',
    label: string,
    hint: string,
    rows: number,
  ) => (
    <div className="ops-grid-2">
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
        hint="Empty lines or fields show the English text."
        name={`${name}Bg`}
        lang="bg"
        rows={rows}
        defaultValue={values[`${name}Bg`] ?? ''}
      />
    </div>
  )
  const labelPair = (hint: string) => (
    <div className="ops-grid-2">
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
    case 'text':
      return pair(
        'body',
        'Text',
        'Plain text. A blank line starts a new paragraph.',
        6,
      )
    case 'steps':
      return pair(
        'steps',
        'Steps',
        'One step per line. Line 2 in Bulgarian translates line 2 in English.',
        6,
      )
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
          {labelPair('Like "Wi-Fi password".')}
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
  const [type, setType] = useState<EditableBlockType>(block?.type ?? 'text')
  const [issues, setIssues] = useState<
    Readonly<Partial<Record<string, string>>>
  >({})
  const values = block?.type === type ? formValuesOf(block) : {}
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const value = blockFromForm(type, (name) => String(data.get(name) ?? ''))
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
      onChange={clear}
      noValidate
    >
      <SelectField
        label="Block type"
        name="type"
        options={options(BLOCK_TYPE_NAMES, EDITABLE_TYPES)}
        placeholder={false}
        value={type}
        onChange={(event) => {
          const next = EDITABLE_TYPES.find((t) => t === event.target.value)
          if (next) setType(next)
          setIssues({})
        }}
      />
      <TypeFields key={type} type={type} values={values} issues={issues} />
      <Cluster>
        <Button type="submit" variant="primary" isLoading={isBusy}>
          {blockId === null ? 'Add block' : 'Save block'}
        </Button>
        <Button variant="quiet" onClick={onDone} disabled={isBusy}>
          Cancel
        </Button>
      </Cluster>
      <ActionStatus line={line} onLoadLatest={onLoadLatest} />
    </form>
  )
}
