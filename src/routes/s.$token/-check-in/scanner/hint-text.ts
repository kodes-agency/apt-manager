// The words of the camera screen's hint line for a scanner state, with a tone for its colour. Pure.
import type { FlowDocument, ScannerState } from '#/modules/mrz'
import type { ScannerT } from './messages'

export type HintTone = 'plain' | 'warn' | 'ok'

export interface HintLine {
  readonly text: string
  readonly tone: HintTone
}

const KEYS = {
  starting: ['hintStarting', 'plain'],
  dark: ['hintDark', 'warn'],
  glare: ['hintGlare', 'warn'],
  closer: ['hintCloser', 'plain'],
  further: ['hintFurther', 'plain'],
  straighten: ['hintStraighten', 'plain'],
  steady: ['hintSteady', 'warn'],
  read: ['hintRead', 'ok'],
  confirm: ['hintConfirm', 'ok'],
  manual: ['hintManual', 'plain'],
  manualFailed: ['hintManualFailed', 'warn'],
  failed: ['hintFailed', 'warn'],
} as const satisfies Record<
  Exclude<ScannerState['hint'], 'find' | 'preparing'>,
  readonly [Parameters<ScannerT>[0], HintTone]
>

export function hintText(
  t: ScannerT,
  state: ScannerState,
  doc: FlowDocument,
): HintLine {
  if (state.step === 'done') return { text: t('hintDone'), tone: 'ok' }
  switch (state.hint) {
    case 'find':
      return {
        text: t(doc === 'passport' ? 'hintFindPassport' : 'hintFindId'),
        tone: 'plain',
      }
    case 'preparing':
      return {
        text:
          state.progress === null
            ? t('hintPreparing')
            : t('hintPreparingPercent', { percent: state.progress }),
        tone: 'plain',
      }
    default: {
      const [key, tone] = KEYS[state.hint]
      return { text: t(key), tone }
    }
  }
}
