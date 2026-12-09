// The old home of the owner's action hook. It moved to -shared/use-admin-action.ts, and the result type is now
// `ActionLine` (-shared/action-line.ts). This is only the old shape for the pages that still import it from here
// (the settings group form, the house rules form and the guidebook editor); each one switches its import to
// -shared/ and this file goes.
import type { ActionAnswer, ActionLine } from '../-shared/action-line'
import { ActionStatus as LineStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

export function useAction() {
  const { isBusy, line, run, clear } = useAdminAction()
  return {
    isBusy,
    result: line,
    run: (call: () => Promise<ActionAnswer>) => run(call),
    clear,
  }
}

export function ActionStatus({
  result,
}: {
  readonly result: ActionLine | null
}) {
  return <LineStatus line={result} />
}
