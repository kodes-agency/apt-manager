// The "a saved report could not be sent" notice must reach the guest on whatever guest page the flush ran, not only
// on the report page (decision 57). The flush leaves a flag in sessionStorage (gone when the tab closes); the layout
// shows the notice while the flag is set. The flag holds no text, only that something was dropped.
const KEY = 'problem-outbox-dropped'

/** The part of `Storage` used here (sessionStorage may be missing or refuse writes). */
export interface FlagStorage {
  readonly getItem: (key: string) => string | null
  readonly setItem: (key: string, value: string) => void
}

export function markDropped(storage: FlagStorage | undefined): void {
  try {
    storage?.setItem(KEY, '1')
  } catch {
    // Storage refused: the live event still shows the notice on the page that is open.
  }
}

export function wasDropped(storage: FlagStorage | undefined): boolean {
  try {
    return storage?.getItem(KEY) === '1'
  } catch {
    return false
  }
}
