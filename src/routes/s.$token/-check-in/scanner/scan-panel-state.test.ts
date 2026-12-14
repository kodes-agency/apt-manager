import { describe, expect, test } from 'vitest'
import {
  ISSUE_PICK_NONE,
  IDLE,
  isBlockedProblem,
  issueDateFill,
  scanPanelReducer,
} from './scan-panel-state'
import type { ScanPanelEvent, ScanPanelState } from './scan-panel-state'
import type { ScanFill } from './scan-fill'

// Stands in for the loaded scanner and its camera screen; the reducer only carries them.
type FakeKit = { readonly name: string }
type State = ScanPanelState<FakeKit>
const reduce = (state: State, event: ScanPanelEvent<FakeKit>): State =>
  scanPanelReducer(state, event)

const kit: FakeKit = { name: 'kit' }
const fill: ScanFill = {
  values: {
    citizenship: 'BG',
    firstName: 'ANA',
    middleName: '',
    lastName: 'TEST',
    birthDate: '1995-08-01',
    sex: 'F',
    egn: '',
    documentType: 'ICA',
    documentNumber: 'AA0000000',
    documentCountry: 'BG',
    documentIssuedOn: '',
  },
  notices: [],
  issueChoices: ['2020-02-28', '2020-02-29'],
}

const loading: State = { kind: 'loading', doc: 'id' }
const camera: State = { kind: 'camera', doc: 'id', kit }
const problem: State = { kind: 'problem', problem: 'denied' }
const filled: State = { kind: 'filled', fill, issuePick: '' }
const everyState: readonly State[] = [IDLE, loading, camera, problem, filled]

describe('the scan panel starts idle', () => {
  test('before anything is chosen', () => {
    expect(IDLE).toEqual({ kind: 'idle' })
  })
})

describe('choosing a document', () => {
  test.each(['id', 'passport'] as const)(
    'a tap on %s starts loading the scanner',
    (doc) => {
      expect(reduce(IDLE, { type: 'chosen', doc })).toEqual({
        kind: 'loading',
        doc,
      })
    },
  )

  test('a tap from any state starts loading again', () => {
    for (const state of everyState) {
      expect(reduce(state, { type: 'chosen', doc: 'passport' })).toEqual({
        kind: 'loading',
        doc: 'passport',
      })
    }
  })
})

describe('the scanner finishing loading', () => {
  test('opens the camera when it can be used', () => {
    expect(
      reduce(loading, { type: 'loaded', doc: 'id', kit, unavailable: null }),
    ).toEqual({ kind: 'camera', doc: 'id', kit })
  })

  test('shows why when the browser has no usable camera', () => {
    expect(
      reduce(loading, {
        type: 'loaded',
        doc: 'id',
        kit,
        unavailable: 'insecure',
      }),
    ).toEqual({ kind: 'problem', problem: 'insecure' })
  })

  test('shows "loadFailed" when the scanner could not be loaded', () => {
    expect(reduce(loading, { type: 'loadFailed' })).toEqual({
      kind: 'problem',
      problem: 'loadFailed',
    })
  })
})

describe('what the camera screen reports', () => {
  test('a capture fills the card with nothing picked yet', () => {
    expect(reduce(camera, { type: 'captured', fill })).toEqual({
      kind: 'filled',
      fill,
      issuePick: '',
    })
  })

  test.each(['denied', 'missing', 'busy', 'error', 'stopped'] as const)(
    'a "%s" problem closes the camera and says so',
    (reported) => {
      expect(reduce(camera, { type: 'problem', problem: reported })).toEqual({
        kind: 'problem',
        problem: reported,
      })
    },
  )

  test('closing the camera goes back to idle', () => {
    expect(reduce(camera, { type: 'reset' })).toEqual(IDLE)
  })
})

describe('trying again', () => {
  test('"Try again" after a problem goes back to idle', () => {
    expect(reduce(problem, { type: 'reset' })).toEqual(IDLE)
  })

  test('"Scan again" after a fill goes back to idle, dropping the fill', () => {
    expect(reduce(filled, { type: 'reset' })).toEqual(IDLE)
  })

  test('a new capture after a problem fills the card', () => {
    expect(reduce(problem, { type: 'captured', fill }).kind).toBe('filled')
  })

  test('a document can be chosen again after a problem', () => {
    const next = reduce(problem, { type: 'chosen', doc: 'id' })
    expect(next).toEqual({ kind: 'loading', doc: 'id' })
    expect(
      reduce(next, { type: 'loaded', doc: 'id', kit, unavailable: null }),
    ).toEqual(camera)
  })
})

describe('picking the date of issue', () => {
  test('is kept in the filled state, with the fill unchanged', () => {
    expect(
      reduce(filled, { type: 'issuePicked', value: '2020-02-29' }),
    ).toEqual({ kind: 'filled', fill, issuePick: '2020-02-29' })
  })

  test('can be changed to another date', () => {
    const picked = reduce(filled, { type: 'issuePicked', value: '2020-02-28' })
    expect(
      reduce(picked, { type: 'issuePicked', value: '2020-02-29' }),
    ).toEqual({ kind: 'filled', fill, issuePick: '2020-02-29' })
  })

  test('is ignored in every other state', () => {
    for (const state of [IDLE, loading, camera, problem]) {
      expect(reduce(state, { type: 'issuePicked', value: '2020-02-29' })).toBe(
        state,
      )
    }
  })

  test('a date picked puts that date in the card', () => {
    expect(issueDateFill('2020-02-29')).toEqual({
      documentIssuedOn: '2020-02-29',
    })
  })

  test('"none of these" clears the date of issue', () => {
    expect(issueDateFill(ISSUE_PICK_NONE)).toEqual({ documentIssuedOn: '' })
  })
})

describe('a capture', () => {
  test('fills the card from any state, since the camera screen reports it only while it is open', () => {
    for (const state of everyState) {
      expect(reduce(state, { type: 'captured', fill }).kind).toBe('filled')
    }
  })
})

describe('which problems send the guest to another browser', () => {
  test.each(['denied', 'unsupported', 'insecure'] as const)(
    '"%s" does',
    (blocked) => {
      expect(isBlockedProblem(blocked)).toBe(true)
    },
  )

  test.each(['missing', 'busy', 'error', 'stopped', 'loadFailed'] as const)(
    '"%s" does not',
    (other) => {
      expect(isBlockedProblem(other)).toBe(false)
    },
  )
})
