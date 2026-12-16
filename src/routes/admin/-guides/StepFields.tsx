import { useId, useRef, useState } from 'react'
import { MAX_STEPS, MAX_STEP_LENGTH } from '#/modules/guides'
import { Button, Cluster, TextAreaField } from '#/ui'
import { PhotoPicker } from './PhotoPicker'
import type { StepDraft } from './block-form'
import { pairedLines } from './block-form'

interface Props {
  readonly guideId: string
  readonly steps: readonly StepDraft[]
  readonly change: (next: StepDraft[]) => void
  readonly disabled: boolean
  readonly onBusy: (busy: boolean) => void
  readonly error?: string
}

function PasteSteps({
  add,
  disabled,
}: {
  readonly add: (lines: StepDraft['text'][]) => void
  readonly disabled: boolean
}) {
  const [en, setEn] = useState('')
  const [bg, setBg] = useState('')
  const [error, setError] = useState('')
  function apply() {
    const lines = pairedLines(en, bg)
    if (!lines.length || lines.length > MAX_STEPS) {
      setError('Paste 1 to ' + MAX_STEPS + ' steps.')
      return
    }
    if (
      lines.some(
        (line) =>
          line.en.length > MAX_STEP_LENGTH || line.bg.length > MAX_STEP_LENGTH,
      )
    ) {
      setError(
        'Each step can have up to ' +
          MAX_STEP_LENGTH +
          ' characters per language.',
      )
      return
    }
    add(lines)
  }
  return (
    <details className="guides-paste">
      <summary>Paste several steps</summary>
      <p>
        One step per line. Put each translation on the matching line, or leave
        it blank.
      </p>
      <div className="guides-pair">
        <TextAreaField
          value={en}
          onChange={(event) => setEn(event.target.value)}
          label="Steps (English)"
          rows={4}
        />
        <TextAreaField
          value={bg}
          onChange={(event) => setBg(event.target.value)}
          label="Steps (Bulgarian)"
          lang="bg"
          rows={4}
        />
      </div>
      {error ? (
        <p role="alert" className="guides-form-error">
          {error}
        </p>
      ) : null}
      <Button disabled={disabled} onClick={apply} variant="secondary">
        Use these steps
      </Button>
    </details>
  )
}

export function StepFields({
  guideId,
  steps,
  change,
  disabled,
  onBusy,
  error,
}: Props) {
  const id = useId()
  const [removed, setRemoved] = useState<{
    step: StepDraft
    index: number
  } | null>(null)
  const nextKey = useRef(Math.max(MAX_STEPS, ...steps.map((step) => step.key)))
  const blank =
    steps.length === 1 &&
    !steps[0].text.en &&
    !steps[0].text.bg &&
    !steps[0].mediaId
  function edit(current: StepDraft, updated: Partial<StepDraft>) {
    change(
      steps.map((step) =>
        step.key === current.key ? { ...step, ...updated } : step,
      ),
    )
  }
  function move(index: number, to: number) {
    const next = steps.slice()
    next.splice(to, 0, ...next.splice(index, 1))
    change(next)
  }
  function add(lines: StepDraft['text'][], replace = false) {
    const added = lines.map((text) => ({ text, key: ++nextKey.current }))
    change([...(replace ? [] : steps), ...added])
    requestAnimationFrame(() =>
      document.getElementById(id + '-' + added[0].key)?.focus(),
    )
  }
  const atLimit = steps.length >= MAX_STEPS
  return (
    <div className="guides-steps">
      {blank ? (
        <PasteSteps add={(lines) => add(lines, true)} disabled={disabled} />
      ) : null}
      {steps.map((step, i) => {
        const n = i + 1
        const missing = error && !step.text.en.trim() && !step.text.bg.trim()
        return (
          <fieldset key={step.key} className="guides-step">
            <legend className="ui-visually-hidden">Step {n}</legend>
            <div className="guides-step__bar">
              <strong>Step {n}</strong>
              <div className="guides-tools">
                <button
                  type="button"
                  disabled={disabled || i === 0}
                  aria-label={'Move step ' + n + ' up'}
                  onClick={() => move(i, i - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={disabled || n === steps.length}
                  aria-label={'Move step ' + n + ' down'}
                  onClick={() => move(i, i + 1)}
                >
                  ↓
                </button>
                {steps.length > 1 ? (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={'Remove step ' + n}
                    onClick={() => {
                      setRemoved({ step, index: i })
                      change(steps.filter((s) => s.key !== step.key))
                    }}
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </div>
            <div className="guides-pair">
              <TextAreaField
                id={id + '-' + step.key}
                label="English"
                aria-label={'Step ' + n + ' (English)'}
                lang="en"
                rows={2}
                maxLength={MAX_STEP_LENGTH}
                value={step.text.en}
                error={
                  missing
                    ? 'Write this step in English or Bulgarian.'
                    : undefined
                }
                onChange={(event) =>
                  edit(step, { text: { ...step.text, en: event.target.value } })
                }
              />
              <TextAreaField
                label="Bulgarian"
                aria-label={'Step ' + n + ' (Bulgarian)'}
                lang="bg"
                rows={2}
                maxLength={MAX_STEP_LENGTH}
                value={step.text.bg}
                onChange={(event) =>
                  edit(step, { text: { ...step.text, bg: event.target.value } })
                }
              />
            </div>
            <PhotoPicker
              guideId={guideId}
              mediaId={step.mediaId ?? null}
              step={n}
              disabled={disabled}
              onBusy={onBusy}
              onChange={(mediaId) => edit(step, { mediaId })}
            />
          </fieldset>
        )
      })}
      {error ? (
        <p role="alert" className="guides-form-error">
          {error}
        </p>
      ) : null}
      <Cluster gap="xs">
        {atLimit ? (
          <span>Maximum of {MAX_STEPS} steps.</span>
        ) : (
          <Button
            icon="plus"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => add([{ en: '', bg: '' }])}
          >
            Add step
          </Button>
        )}
        {removed && !atLimit ? (
          <Button
            variant="quiet"
            size="sm"
            disabled={disabled}
            onClick={() => {
              const next = steps.slice()
              next.splice(removed.index, 0, removed.step)
              setRemoved(null)
              change(next)
            }}
          >
            Undo step removal
          </Button>
        ) : null}
      </Cluster>
    </div>
  )
}
