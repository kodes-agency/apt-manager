// Where the guest is in check-in. A labelled, numbered list (not a navigation landmark: it holds no links): done
// steps get a tick, the current one aria-current="step". role="list" because Safari drops list semantics from a
// list styled without markers.
// Phones show "Step 2 of 4" with a ruled progress line and the current step's name; wider screens show every step.
import type { ReactNode } from 'react'
import { useT } from '../locale'
import { uiMessages } from '../messages'
import { Icon } from '../icons'

export interface Step {
  readonly id: string
  readonly label: ReactNode
}

export interface StepperProps {
  readonly steps: ReadonlyArray<Step>
  /** Index of the current step, from 0. Steps before it are done. */
  readonly current: number
  readonly label?: string
}

type StepState = 'done' | 'current' | 'upcoming'

function stateOf(index: number, current: number): StepState {
  if (index < current) return 'done'
  return index === current ? 'current' : 'upcoming'
}

export function Stepper({ steps, current, label }: StepperProps) {
  const t = useT(uiMessages)
  const total = steps.length
  const position = Math.min(Math.max(current, 0), Math.max(total - 1, 0))
  return (
    <div className="ui-stepper">
      <p className="ui-stepper__summary" aria-hidden="true">
        <span className="ui-stepper__count">
          {t('stepOf', { current: position + 1, total })}
        </span>
        <span className="ui-stepper__now">{steps[position]?.label}</span>
      </p>
      <ol
        className="ui-stepper__list"
        role="list"
        aria-label={label ?? t('progress')}
        data-step={position + 1}
        data-total={total}
      >
        {steps.map((step, index) => {
          const state = stateOf(index, position)
          return (
            <li
              key={step.id}
              className="ui-stepper__step"
              data-state={state}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <span className="ui-stepper__marker" aria-hidden="true">
                {state === 'done' ? <Icon name="check" /> : index + 1}
              </span>
              <span className="ui-stepper__label">
                {step.label}
                {state === 'done' ? (
                  <span className="ui-visually-hidden"> ({t('stepDone')})</span>
                ) : null}
                {state === 'current' ? (
                  <span className="ui-visually-hidden">
                    {' '}
                    ({t('stepCurrent')})
                  </span>
                ) : null}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
