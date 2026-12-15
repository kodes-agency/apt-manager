import { useEffect, useState } from 'react'

// A suspended tab may miss its timer. Recheck before showing the page again.
// A slow device clock cannot extend the window past its server-reported remaining duration.
export function useWindowEnded(end: number, server: number) {
  const [expired, setExpired] = useState<number | null>(null)
  useEffect(() => {
    const started = Date.now()
    const deadline = Math.min(end, started + (end - server))
    let timer: ReturnType<typeof setTimeout>
    const check = () => {
      clearTimeout(timer)
      const left = deadline - Date.now()
      if (left <= 0) setExpired(end)
      else timer = setTimeout(check, Math.min(left, 60_000))
    }
    check()
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [end, server])
  return expired === end
}
