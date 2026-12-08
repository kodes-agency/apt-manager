// One danger notice on every admin page when the production server lacks setup it cannot run without (a variable that
// was lost or never set). The list comes from the layout loader; it is empty outside production.
import type { AdminLayoutView } from '#/server/admin/layout-work'
import { Notice } from '#/ui'
import { missingSetupLines } from './missing-setup'

export function MissingSetupNotice({
  layout,
}: {
  readonly layout: AdminLayoutView | null
}) {
  const lines = layout === null ? [] : missingSetupLines(layout.missingSetup)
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
      Set the variables in Railway, then redeploy.
    </Notice>
  )
}
