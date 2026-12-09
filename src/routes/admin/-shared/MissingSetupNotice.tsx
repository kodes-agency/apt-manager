// One danger notice on every admin page when the production server lacks setup it cannot run without (a variable that
// was lost or never set, or a setting such as the house rules), and beside it a calmer one listing the automations
// paused on purpose. Both lists come from the layout loader; missing setup is empty outside production, a pause can be
// listed anywhere.
import type { AdminLayoutView } from '#/server/admin/layout-work'
import { Notice } from '#/ui'
import { missingSetupLines, needsRailway, pausedLines } from './missing-setup'

export function MissingSetupNotice({
  layout,
}: {
  readonly layout: AdminLayoutView | null
}) {
  if (layout === null) return null
  return (
    <>
      <MissingSetup
        lines={missingSetupLines(layout.missingSetup)}
        railway={needsRailway(layout.missingSetup)}
      />
      <PausedOnPurpose lines={pausedLines(layout.pausedSteps)} />
    </>
  )
}

function MissingSetup({
  lines,
  railway,
}: {
  readonly lines: readonly string[]
  /** A Railway variable is among them: say how those are set. */
  readonly railway: boolean
}) {
  if (lines.length === 0) return null
  return (
    <Notice
      tone="danger"
      title="This server is missing setup it needs"
      announce="none"
    >
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {railway ? 'Set the variables in Railway, then redeploy.' : null}
    </Notice>
  )
}

/** Not a fault: an information notice, so it never reads like the danger one above. */
function PausedOnPurpose({ lines }: { readonly lines: readonly string[] }) {
  if (lines.length === 0) return null
  return (
    <Notice tone="info" title="Paused on purpose" announce="none">
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Notice>
  )
}
