// Shown on every guest page of the stay after a flush dropped a saved report the server refused (decision 57): the
// guest is pointed to the booking chat. Remembered for the tab (dropped-flag.ts), so it also shows on the page the
// guest moves to.
import { useEffect, useState } from 'react'
import { Notice, useT } from '#/ui'
import { wasDropped } from './dropped-flag'
import { OUTBOX_CHANGED } from './report-outbox'
import { reportMessages } from './report-messages'

export function DroppedNotice() {
  const t = useT(reportMessages)
  const [isDropped, setIsDropped] = useState(false)
  useEffect(() => {
    const show = () => setIsDropped(wasDropped(window.sessionStorage))
    show()
    window.addEventListener(OUTBOX_CHANGED, show)
    return () => window.removeEventListener(OUTBOX_CHANGED, show)
  }, [])
  if (!isDropped) return null
  return (
    <Notice tone="warning" announce="polite">
      {t('refusedLater')}
    </Notice>
  )
}
