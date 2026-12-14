// House rules as signs. `rows` gives each rule its sign, title and one line of detail: one sheet of rows on a
// phone, tiles side by side where there is room. `compact` is a small grid of signs with titles only, for a
// reminder. Any number of rules, including one. The sign is a picture only, so each rule also says in hidden words
// whether it forbids or asks: a screen reader hears "Not allowed: Smoking" whatever the owner's title.
import { cx } from '../class-names'
import { useT } from '../locale'
import { uiMessages } from '../messages'
import { RuleSign } from './RuleSign'
import type { RuleSignKind, RuleSignName } from './RuleSign'

export interface Rule {
  readonly sign: RuleSignName
  readonly kind: RuleSignKind
  readonly title: string
  /** Empty when the rule stands on its title alone. */
  readonly detail?: string
}

export interface RuleListProps {
  readonly rules: ReadonlyArray<Rule>
  readonly layout?: 'rows' | 'compact'
  /** Names the list for screen readers when no heading does. */
  readonly label?: string
  readonly className?: string
}

export function RuleList({
  rules,
  layout = 'rows',
  label,
  className,
}: RuleListProps) {
  const t = useT(uiMessages)
  return (
    <ul
      className={cx('ui-rules', `ui-rules--${layout}`, className)}
      aria-label={label}
    >
      {rules.map((rule, index) => (
        // The owner may repeat a title, so the place in the list is part of the key.
        <li className="ui-rules__item" key={`${index}-${rule.title}`}>
          <RuleSign
            name={rule.sign}
            kind={rule.kind}
            size={layout === 'compact' ? 'sm' : 'md'}
          />
          <div className="ui-rules__text">
            <span className="ui-visually-hidden">
              {rule.kind === 'forbidden' ? t('ruleForbidden') : t('ruleAsked')}
            </span>
            <span className="ui-rules__title">{rule.title}</span>
            {layout === 'rows' && rule.detail ? (
              <span className="ui-rules__detail">{rule.detail}</span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  )
}
