// Public API of the MRZ module (browser-only; server code must not import it). The document scanner and every rule
// it applies on top of a parsed MRZ load only when the guest taps Scan: loadLiveScanner() imports them with
// import(), so nothing of the scanner (rules, camera, OCR, the `mrz` parser) is in the check-in page load. Only
// types are exported statically. The rules' own files (suggestions.ts, issue-date.ts, cyrillic.ts, name-votes.ts,
// flow.ts, guide.ts) are tested where they are.

/** The live scanner and its rules, loaded on demand (one chunk; tesseract.js and mrz load in turn when it starts). */
export const loadLiveScanner = () => import('./live-scanner')

export type { IsoDate, ParsedMrz, ParsedMrzFields } from './types'
export type { CheckInSuggestions, SuggestionWarning } from './suggestions'
export type {
  DeduceInput,
  IssueCandidate,
  IssueDateStatus,
  IssueDateSuggestion,
} from './issue-date'
export type { DocumentRules, RuleTable, ValidityRule } from './issue-date-rules'
export type { NameDecision, NameReading, NameVoteLimits } from './name-votes'
export type { Flow, FlowDocument, FlowEvent, FlowStep } from './flow'
export type {
  BandGeometry,
  FrameStats,
  Hint,
  LocatedBand,
  Rect,
  Size,
} from './guide'
export type {
  CameraProblem,
  GuideBox,
  LiveScanner,
  LiveScannerOptions,
  ScanHint,
  ScannerState,
} from './live-scanner'
export type { CyrillicNames, ScanResult } from './scan-result'
