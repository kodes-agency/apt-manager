import { useEffect, useRef, useState } from 'react'

type CopyState = 'idle' | 'copied' | 'failed'
const COPIED_FOR_MS = 2_500

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    return false
  }
}

export function useCopyText(value: string) {
  const [state, setState] = useState<CopyState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const copy = async () => {
    const copied = await copyText(value)
    setState(copied ? 'copied' : 'failed')
    if (timer.current) clearTimeout(timer.current)
    if (copied)
      timer.current = setTimeout(() => setState('idle'), COPIED_FOR_MS)
  }
  return { state, copy }
}
