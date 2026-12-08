// Draft or published, as a stamp in the ledger's margin (the look of the status pills, its own two tones).
import type { GuideStatus } from '#/modules/guides'
import { Icon } from '#/ui'
import { STATUS_NAMES } from './labels'

export function GuideStatusPill({ status }: { readonly status: GuideStatus }) {
  return (
    <span className="guides-pill" data-status={status}>
      <Icon name={status === 'published' ? 'check' : 'ledger'} />
      {STATUS_NAMES[status]}
    </span>
  )
}
