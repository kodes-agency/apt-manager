import { describe, expect, test } from 'vitest'
import type { GuestOutcome } from '#/server/guest/check-in'
import { cardWith } from './form-model'
import type { PayloadRules } from './form-model'
import {
  SAVER_START,
  createGuestSaver,
  problemOf,
  stateAfter,
} from './guest-saver'
import type {
  ConfirmRequest,
  SaveRequest,
  SaverSettings,
  SaverState,
} from './guest-saver'

// No countries are known, so every given field is sent and the rules table is never read.
const asked: PayloadRules = {
  rules: {
    bg: unusedGroup(),
    eea_ch: unusedGroup(),
    oecd: unusedGroup(),
    other: unusedGroup(),
  },
  countries: [],
}
function unusedGroup(): PayloadRules['rules']['bg'] {
  return {
    nameScript: 'latin',
    fields: {
      firstName: 'required',
      middleName: 'optional',
      lastName: 'required',
      birthDate: 'required',
      sex: 'required',
      egn: 'not_asked',
      documentType: 'optional',
      documentNumber: 'optional',
      documentCountry: 'optional',
      documentIssuedOn: 'optional',
    },
  }
}

const SETTINGS: SaverSettings = {
  token: 'link-token',
  isLead: true,
  entryMethod: 'typed',
  asked,
}

const guestView = (id: string) => ({
  id,
  position: 1,
  isLead: true,
  status: 'draft' as const,
  entryMethod: 'typed' as const,
  citizenshipGroup: null,
  isMinor: false,
  arrivalOn: null,
  departureOn: null,
  purged: false,
})
const guestAnswer = (id: string) => ({
  kind: 'ok' as const,
  guest: guestView(id),
  errors: [],
  warnings: [],
})
const okOutcome = (id = 'guest-1'): GuestOutcome => guestAnswer(id)
const invalidOutcome: GuestOutcome = {
  kind: 'invalid',
  issues: [{ field: 'firstName', code: 'required' }],
}

const card = (firstName: string) => cardWith({ citizenship: 'BG', firstName })

type Answer = GuestOutcome | Error

/** A fake server: answers come from a script, in order, and every request is written down. */
function fakeServer(
  saveAnswers: readonly Answer[],
  confirmAnswers: readonly Answer[] = [],
) {
  const log = {
    saves: [] as SaveRequest[],
    confirms: [] as ConfirmRequest[],
    states: [] as SaverState[],
    order: [] as string[],
  }
  const answer = (queue: Answer[]) => {
    const next = queue.shift()
    if (next === undefined)
      throw new Error('the fake server ran out of answers')
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  }
  const saves = [...saveAnswers]
  const confirms = [...confirmAnswers]
  const ports = {
    save: (request: SaveRequest) => {
      log.saves.push(request)
      log.order.push('save')
      return answer(saves)
    },
    confirm: (request: ConfirmRequest) => {
      log.confirms.push(request)
      log.order.push('confirm')
      return answer(confirms)
    },
    onState: (state: SaverState) => {
      log.states.push(state)
    },
  }
  return { ports, log }
}

function makeSaver(
  saveAnswers: readonly Answer[],
  confirmAnswers: readonly Answer[] = [],
  options: { settings?: () => SaverSettings; guestId?: string | null } = {},
) {
  const server = fakeServer(saveAnswers, confirmAnswers)
  const saver = createGuestSaver(
    server.ports,
    options.settings ?? (() => SETTINGS),
    options.guestId ?? null,
  )
  return { saver, ...server }
}

const lastState = (log: { states: SaverState[] }) => log.states.at(-1)

describe('saving a draft', () => {
  test('sends the trimmed card with the token and the lead flag on the first save', async () => {
    const { saver, log } = makeSaver([okOutcome()])
    await saver.saveDraft(cardWith({ citizenship: ' BG ', firstName: ' Ana ' }))
    expect(log.saves).toEqual([
      {
        token: 'link-token',
        identity: { citizenship: 'BG', firstName: 'Ana' },
        arrivalOn: null,
        departureOn: null,
        entryMethod: 'typed',
        isLead: true,
      },
    ])
  })

  test("sends the guest's own dates apart from the card", async () => {
    const { saver, log } = makeSaver([okOutcome()])
    await saver.saveDraft(
      cardWith({ firstName: 'Ana', arrivalOn: '2026-07-01', departureOn: '' }),
    )
    expect(log.saves[0]).toMatchObject({
      arrivalOn: '2026-07-01',
      departureOn: null,
    })
  })

  test('names the guest, not the lead flag, once the server has made the draft', async () => {
    const { saver, log } = makeSaver([
      okOutcome('guest-7'),
      okOutcome('guest-7'),
    ])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Anna'))
    expect(log.saves[0]).toHaveProperty('isLead', true)
    expect(log.saves[0]).not.toHaveProperty('guestId')
    expect(log.saves[1]).toHaveProperty('guestId', 'guest-7')
    expect(log.saves[1]).not.toHaveProperty('isLead')
  })

  test('starts from the guest id of a draft that already exists', async () => {
    const { saver, log } = makeSaver([okOutcome('guest-3')], [], {
      guestId: 'guest-3',
    })
    await saver.saveDraft(card('Ana'))
    expect(log.saves[0]).toHaveProperty('guestId', 'guest-3')
    expect(log.saves[0]).not.toHaveProperty('isLead')
  })

  test('sends nothing for a blank card', async () => {
    const { saver, log } = makeSaver([])
    await saver.saveDraft(cardWith({}))
    expect(log.saves).toEqual([])
    expect(log.states).toEqual([])
  })

  test('sends nothing when the card is the same as the last saved one', async () => {
    const { saver, log } = makeSaver([okOutcome()])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Ana'))
    expect(log.saves).toHaveLength(1)
  })

  test('treats a space at the end of a value as no change, since the trimmed card is what is compared', async () => {
    const { saver, log } = makeSaver([okOutcome()])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Ana '))
    expect(log.saves).toHaveLength(1)
  })

  test('sends again when the card changed', async () => {
    const { saver, log } = makeSaver([okOutcome(), okOutcome()])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Anna'))
    expect(log.saves).toHaveLength(2)
  })

  test('sends again after a save that did not succeed, even with the same card', async () => {
    const { saver, log } = makeSaver([invalidOutcome, okOutcome()])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Ana'))
    expect(log.saves).toHaveLength(2)
  })

  test('reads the settings afresh at every call', async () => {
    let settings = SETTINGS
    const { saver, log } = makeSaver([okOutcome(), okOutcome()], [], {
      settings: () => settings,
    })
    await saver.saveDraft(card('Ana'))
    settings = { ...SETTINGS, entryMethod: 'scanned' }
    await saver.saveDraft(card('Anna'))
    expect(log.saves.map((request) => request.entryMethod)).toEqual([
      'typed',
      'scanned',
    ])
  })

  test('shows "saving" while the call is out and "saved" after it', async () => {
    const { saver, log } = makeSaver([okOutcome()])
    await saver.saveDraft(card('Ana'))
    expect(log.states.map((state) => state.status)).toEqual(['saving', 'saved'])
  })

  test('keeps what an earlier answer showed while a new save is out', async () => {
    const first: GuestOutcome = {
      ...guestAnswer('guest-1'),
      warnings: [{ field: 'middleName', code: 'recommended_missing' }],
    }
    const { saver, log } = makeSaver([first, okOutcome()])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Anna'))
    expect(log.states[2]).toMatchObject({ status: 'saving' })
    expect(log.states[2]?.warnings).toEqual(log.states[1]?.warnings)
  })
})

describe('what a save leaves on the screen', () => {
  test('a refused card shows its field problems and goes back to idle', async () => {
    const { saver, log } = makeSaver([invalidOutcome])
    await saver.saveDraft(card('Ana'))
    expect(lastState(log)).toEqual({
      status: 'idle',
      errors: [{ field: 'firstName', code: 'required' }],
      warnings: [],
      problem: null,
    })
  })

  test('a server that cannot take the card shows "failed" with the reason', async () => {
    const { saver, log } = makeSaver([
      { kind: 'refused', reason: 'too_many_guests' },
    ])
    await saver.saveDraft(card('Ana'))
    expect(lastState(log)).toEqual({
      ...SAVER_START,
      status: 'failed',
      problem: 'too_many_guests',
    })
  })

  test('a call that threw (no connection) shows "failed" and keeps the earlier errors', async () => {
    const { saver, log } = makeSaver([invalidOutcome, new Error('offline')])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Anna'))
    expect(lastState(log)).toEqual({
      status: 'failed',
      errors: [{ field: 'firstName', code: 'required' }],
      warnings: [],
      problem: null,
    })
  })

  test('a busy stay shows "failed" with "busy", and the same card is sent again on the next try', async () => {
    const { saver, log } = makeSaver([{ kind: 'busy' }, okOutcome()])
    await saver.saveDraft(card('Ana'))
    expect(lastState(log)).toEqual({
      ...SAVER_START,
      status: 'failed',
      problem: 'busy',
    })
    await saver.saveDraft(card('Ana'))
    expect(log.saves).toHaveLength(2)
    expect(log.saves[1]?.identity).toEqual(log.saves[0]?.identity)
    expect(lastState(log)?.status).toBe('saved')
  })

  test('a draft that failed can be sent again, with the guest id unchanged', async () => {
    const { saver, log } = makeSaver([
      okOutcome('guest-2'),
      new Error('offline'),
      okOutcome('guest-2'),
    ])
    await saver.saveDraft(card('Ana'))
    await saver.saveDraft(card('Anna'))
    await saver.saveDraft(card('Anna'))
    expect(log.saves).toHaveLength(3)
    expect(log.saves[2]).toHaveProperty('guestId', 'guest-2')
    expect(lastState(log)?.status).toBe('saved')
  })
})

describe('order of the calls', () => {
  test('runs saves one after another in the order they were made', async () => {
    const { saver, log } = makeSaver([okOutcome(), okOutcome()])
    const first = saver.saveDraft(card('Ana'))
    const second = saver.saveDraft(card('Anna'))
    await Promise.all([first, second])
    // The second save knows the id the first one made.
    expect(log.saves[0]).toHaveProperty('isLead', true)
    expect(log.saves[1]).toHaveProperty('guestId', 'guest-1')
  })

  test('does not start the second save until the first has answered', async () => {
    let release: (outcome: GuestOutcome) => void = () => undefined
    const log: SaveRequest[] = []
    const saver = createGuestSaver(
      {
        save: (request) => {
          log.push(request)
          return new Promise<GuestOutcome>((resolve) => {
            release = resolve
          })
        },
        confirm: () => Promise.reject(new Error('not used')),
        onState: () => undefined,
      },
      () => SETTINGS,
      null,
    )
    const first = saver.saveDraft(card('Ana'))
    const second = saver.saveDraft(card('Anna'))
    await new Promise((resolve) => setImmediate(resolve))
    expect(log).toHaveLength(1)
    release(okOutcome('guest-9'))
    await first
    await new Promise((resolve) => setImmediate(resolve))
    expect(log).toHaveLength(2)
    expect(log[1]).toHaveProperty('guestId', 'guest-9')
    release(okOutcome('guest-9'))
    await second
  })
})

describe('"Save guest"', () => {
  test('saves the draft first, then confirms the guest with the card', async () => {
    const { saver, log } = makeSaver(
      [okOutcome('guest-4')],
      [okOutcome('guest-4')],
    )
    await expect(saver.confirm(card('Ana'))).resolves.toBe('confirmed')
    expect(log.order).toEqual(['save', 'confirm'])
    expect(log.confirms).toEqual([
      {
        token: 'link-token',
        identity: { citizenship: 'BG', firstName: 'Ana' },
        arrivalOn: null,
        departureOn: null,
        guestId: 'guest-4',
        entryMethod: 'typed',
      },
    ])
    expect(lastState(log)?.status).toBe('saved')
  })

  test('skips the draft save when the card was already saved', async () => {
    const { saver, log } = makeSaver(
      [okOutcome('guest-4')],
      [okOutcome('guest-4')],
    )
    await saver.saveDraft(card('Ana'))
    await expect(saver.confirm(card('Ana'))).resolves.toBe('confirmed')
    expect(log.order).toEqual(['save', 'confirm'])
  })

  test('confirms an existing draft even when the card is blank', async () => {
    const { saver, log } = makeSaver([], [invalidOutcome], {
      guestId: 'guest-5',
    })
    await expect(saver.confirm(cardWith({}))).resolves.toBe('errors')
    expect(log.confirms[0]).toHaveProperty('guestId', 'guest-5')
  })

  test('answers "errors" when the server finds field problems, and shows them', async () => {
    const { saver, log } = makeSaver([okOutcome()], [invalidOutcome])
    await expect(saver.confirm(card('Ana'))).resolves.toBe('errors')
    expect(lastState(log)).toMatchObject({
      status: 'idle',
      errors: [{ field: 'firstName', code: 'required' }],
    })
  })

  test('answers "problem" when the server refuses', async () => {
    const { saver, log } = makeSaver(
      [okOutcome()],
      [{ kind: 'refused', reason: 'guest_confirmed' }],
    )
    await expect(saver.confirm(card('Ana'))).resolves.toBe('problem')
    expect(lastState(log)).toMatchObject({
      status: 'failed',
      problem: 'guest_confirmed',
    })
  })

  test('answers "problem" when the server is unavailable', async () => {
    const { saver, log } = makeSaver([okOutcome()], [{ kind: 'unavailable' }])
    await expect(saver.confirm(card('Ana'))).resolves.toBe('problem')
    expect(lastState(log)).toMatchObject({
      status: 'failed',
      problem: 'unavailable',
    })
  })

  test('answers "problem" when the stay is busy, shows "busy" and can be tried again', async () => {
    const { saver, log } = makeSaver([], [{ kind: 'busy' }, okOutcome()], {
      guestId: 'guest-1',
    })
    expect(await saver.confirm(cardWith({}))).toBe('problem')
    expect(lastState(log)?.problem).toBe('busy')
    expect(await saver.confirm(cardWith({}))).toBe('confirmed')
  })

  test('answers "problem" when the confirm call threw, and can be tried again', async () => {
    const { saver, log } = makeSaver(
      [okOutcome()],
      [new Error('offline'), okOutcome()],
    )
    await expect(saver.confirm(card('Ana'))).resolves.toBe('problem')
    expect(lastState(log)?.status).toBe('failed')
    await expect(saver.confirm(card('Ana'))).resolves.toBe('confirmed')
  })

  test('shows "saving" while the confirm call is out', async () => {
    const { saver, log } = makeSaver([okOutcome()], [okOutcome()])
    await saver.confirm(card('Ana'))
    expect(log.states.map((state) => state.status)).toEqual([
      'saving',
      'saved',
      'saving',
      'saved',
    ])
  })
})

describe('"Save guest" when no draft exists on the server', () => {
  test('a blank card gets the "citizenship required" error and no call is made', async () => {
    const { saver, log } = makeSaver([])
    await expect(saver.confirm(cardWith({}))).resolves.toBe('errors')
    expect(log.order).toEqual([])
    expect(lastState(log)).toEqual({
      ...SAVER_START,
      errors: [{ field: 'citizenship', code: 'required' }],
    })
  })

  test('a typed card whose draft had field problems keeps those problems', async () => {
    const { saver, log } = makeSaver([invalidOutcome])
    await expect(saver.confirm(card('Ana'))).resolves.toBe('errors')
    expect(log.order).toEqual(['save'])
    expect(lastState(log)?.errors).toEqual([
      { field: 'firstName', code: 'required' },
    ])
  })

  test('a typed card whose draft could not be saved answers "problem" and keeps the failure', async () => {
    const { saver, log } = makeSaver([new Error('offline')])
    await expect(saver.confirm(card('Ana'))).resolves.toBe('problem')
    expect(lastState(log)?.status).toBe('failed')
    expect(lastState(log)?.errors).toEqual([])
  })

  test('a refused draft answers "problem" and shows the reason', async () => {
    const { saver, log } = makeSaver([
      { kind: 'refused', reason: 'lead_exists' },
    ])
    await expect(saver.confirm(card('Ana'))).resolves.toBe('problem')
    expect(lastState(log)).toMatchObject({
      status: 'failed',
      problem: 'lead_exists',
    })
  })
})

describe('the problem a refusal names', () => {
  test.each([
    'lead_exists',
    'too_many_guests',
    'guest_not_found',
    'guest_confirmed',
  ] as const)('"%s" is shown as itself', (reason) => {
    expect(problemOf({ kind: 'refused', reason })).toBe(reason)
  })

  test.each(['no_house_rules', 'house_rules_changed', 'blocked'] as const)(
    '"%s" is shown as "other"',
    (reason) => {
      expect(problemOf({ kind: 'refused', reason })).toBe('other')
    },
  )

  test('a busy stay is "busy", not a refusal', () => {
    expect(problemOf({ kind: 'busy' })).toBe('busy')
  })

  test('an unavailable server is "unavailable"', () => {
    expect(problemOf({ kind: 'unavailable' })).toBe('unavailable')
  })

  test('answers that are not a failure name no problem', () => {
    expect(problemOf(okOutcome())).toBeNull()
    expect(problemOf(invalidOutcome)).toBeNull()
  })

  test('the state after a failure clears the earlier errors and warnings', () => {
    expect(stateAfter({ kind: 'unavailable' })).toEqual({
      status: 'failed',
      errors: [],
      warnings: [],
      problem: 'unavailable',
    })
  })
})
