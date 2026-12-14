// The guest layout opens the link before every navigation under it (src/routes/s.$token/route.tsx). A check-in step is a
// navigation of its own (?step=...), so each step, and each Back between steps, would wait on that round trip, and a
// failed one would put the error page in place of the check-in half way through. A move that changes only the search
// of the page on screen keeps the shell that page already has. A new page, another language, a reload and a retry
// (the same address again) still open the link, and every server function the page calls opens it on its own anyway.
import type { Locale } from '#/ui'

/** What the guest layout puts in its route context: whether the link opened, and the page language. */
export interface GuestShellContext {
  readonly kind: 'ok' | 'unavailable'
  readonly locale: Locale
}

/** The shell on screen, with the address it was shown for. */
export interface ShownShell {
  readonly pathname: string
  readonly searchStr: string
  readonly lang: Locale | undefined
  readonly shell: GuestShellContext
}

/** The navigation the layout is about to load, as the router describes it. */
export interface ShellMove {
  readonly cause: 'enter' | 'stay' | 'preload'
  readonly pathname: string
  readonly searchStr: string
  readonly lang: Locale | undefined
}

/** The shell to keep for this move, or undefined when the link must be opened again. Pure, so it is unit-tested. */
export function keptShell(
  shown: ShownShell | undefined,
  move: ShellMove,
): GuestShellContext | undefined {
  if (shown === undefined || move.cause !== 'stay') return undefined
  if (shown.shell.kind !== 'ok') return undefined
  const isSearchOnly =
    shown.pathname === move.pathname &&
    shown.lang === move.lang &&
    shown.searchStr !== move.searchStr
  return isSearchOnly ? shown.shell : undefined
}

// The browser's one router has one page on screen; the layout records it after each render (a layout effect, so it is
// there before any navigation the page starts). Never written on the server, where every request gets a fresh router
// and no navigation is a 'stay', so nothing here is shared between requests.
let shownShell: ShownShell | undefined

export function rememberShownShell(shown: ShownShell): void {
  shownShell = shown
}

/** The shell to keep for this move in this browser, or undefined. */
export function shellToKeep(move: ShellMove): GuestShellContext | undefined {
  return keptShell(shownShell, move)
}
