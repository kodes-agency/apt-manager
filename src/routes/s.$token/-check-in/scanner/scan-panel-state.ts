// What the "Scan your document" panel is showing, and how each event moves it on: idle, loading the scanner, the
// camera open, a problem, or the filled result. Pure (no React, no camera), so every step is tested without a page;
// ScanPanel.tsx holds the camera, the lazy load and the rendering. `TKit` is whatever the panel loaded for the camera
// screen (the scanner code and the screen component); the reducer only carries it.
import type { CameraProblem, FlowDocument } from '#/modules/mrz'
import type { ScanFill } from './scan-fill'
import type { ScanSuggestions } from '../scanner'

/** Why the panel shows a notice instead of the camera. 'stopped': the camera stopped by itself. */
export type Problem = CameraProblem | 'stopped' | 'loadFailed'

export type ScanPanelState<TKit> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly doc: FlowDocument }
  | { readonly kind: 'camera'; readonly doc: FlowDocument; readonly kit: TKit }
  | { readonly kind: 'problem'; readonly problem: Problem }
  | {
      readonly kind: 'filled'
      readonly fill: ScanFill
      /** The date of issue the guest picked among `fill.issueChoices` ('' while none is picked). */
      readonly issuePick: string
    }

export type ScanPanelEvent<TKit> =
  /** The guest tapped a document. */
  | { readonly type: 'chosen'; readonly doc: FlowDocument }
  /** The scanner and the camera screen loaded; `unavailable` says why the browser has no usable camera. */
  | {
      readonly type: 'loaded'
      readonly doc: FlowDocument
      readonly kit: TKit
      readonly unavailable: CameraProblem | null
    }
  | { readonly type: 'loadFailed' }
  /** The camera screen read the document. */
  | { readonly type: 'captured'; readonly fill: ScanFill }
  /** The camera could not start, or stopped: the scanner has closed itself. */
  | { readonly type: 'problem'; readonly problem: CameraProblem | 'stopped' }
  | { readonly type: 'issuePicked'; readonly value: string }
  /** The camera was closed, or the guest chose "Try again" or "Scan again". */
  | { readonly type: 'reset' }

export const IDLE = { kind: 'idle' } as const satisfies ScanPanelState<never>

/** The choice that says none of the offered dates of issue is the printed one. */
export const ISSUE_PICK_NONE = 'none'

export function scanPanelReducer<TKit>(
  state: ScanPanelState<TKit>,
  event: ScanPanelEvent<TKit>,
): ScanPanelState<TKit> {
  switch (event.type) {
    case 'chosen':
      return { kind: 'loading', doc: event.doc }
    case 'loaded':
      return event.unavailable === null
        ? { kind: 'camera', doc: event.doc, kit: event.kit }
        : { kind: 'problem', problem: event.unavailable }
    case 'loadFailed':
      return { kind: 'problem', problem: 'loadFailed' }
    case 'captured':
      return { kind: 'filled', fill: event.fill, issuePick: '' }
    case 'problem':
      return { kind: 'problem', problem: event.problem }
    case 'issuePicked':
      return state.kind === 'filled'
        ? { ...state, issuePick: event.value }
        : state
    case 'reset':
      return IDLE
  }
}

/** The card's date of issue after the guest's pick; "none of these" leaves it empty. */
export function issueDateFill(
  value: string,
): Pick<ScanSuggestions, 'documentIssuedOn'> {
  return { documentIssuedOn: value === ISSUE_PICK_NONE ? '' : value }
}

/** The camera cannot be used in this browser at all: the guest is sent to a real browser with the link. */
export function isBlockedProblem(problem: Problem): boolean {
  return (
    problem === 'denied' || problem === 'unsupported' || problem === 'insecure'
  )
}
