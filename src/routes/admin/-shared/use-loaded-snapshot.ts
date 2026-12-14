// The state around an owner form's save check (loaded-snapshot.ts holds the rule): what the inputs were filled from,
// and "Load the latest", which reloads the page's data and fills the form again from it.
import { useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { nextLoaded } from './loaded-snapshot'
import type { SnapshotRules } from './loaded-snapshot'

export interface LoadedSnapshot<T> {
  /** What the save is checked against, and what the inputs are filled from. */
  readonly loaded: T
  /**
   * Records this form's own save: the load with the version the save wrote and the content the server answered as
   * stored. The next save sends it at once, even before the reload brings the stored content back (the same version
   * then takes that content).
   */
  readonly confirmSaved: (saved: T) => void
}

export function useLoadedSnapshot<T>(
  current: T,
  rules: SnapshotRules<T>,
): LoadedSnapshot<T> {
  const [loaded, setLoaded] = useState(current)
  const next = nextLoaded(loaded, current, rules)
  // Stored during render (React's "adjusting state when a prop changes"), so the next reload is compared with it.
  if (next !== loaded) setLoaded(next)
  return { loaded: next, confirmSaved: setLoaded }
}

export interface Restart {
  /** A key for the form: it changes when the form starts again. */
  readonly generation: number
  /** "Load the latest": reloads the page's data, then starts the form again from it. */
  readonly restart: () => Promise<void>
}

/** For the component around a form; the form itself is keyed on `generation`. */
export function useRestart(): Restart {
  const router = useRouter()
  const [generation, setGeneration] = useState(0)
  const restart = useCallback(async () => {
    await router.invalidate()
    setGeneration((value) => value + 1)
  }, [router])
  return { generation, restart }
}

/** After "Load the latest" the button is gone with the old form: the keyboard goes to the new form's first field. */
export function useFocusFirstField(
  form: RefObject<HTMLFormElement | null>,
  isRestarted: boolean,
): void {
  useEffect(() => {
    if (!isRestarted) return
    form.current
      ?.querySelector<HTMLElement>(
        'input:not([type="hidden"]), textarea, select',
      )
      ?.focus()
  }, [form, isRestarted])
}
