// What every AccessProvider must do, whatever is behind it: the same cases run against the fake keypad and against
// the SwitchBot adapter (on replayed replies). A case that passes for one and fails for the other is drift between
// them, and the fake is what the flow tests trust.
import { describe, expect, test } from 'vitest'
import type {
  AccessProvider,
  DeviceId,
  ProviderErrorKind,
} from '#/modules/access'

/** The prefix of the codes this app creates: only those have their PIN listed (the adapter's `ownCodePrefix`). */
export const OWN_CODE_PREFIX = 'aptm-'

export interface AccessProviderSetup {
  readonly provider: AccessProvider
  /** A keypad the provider knows. */
  readonly keypad: DeviceId
  /** Requests the provider sent to the vendor; the fake has none to count. */
  readonly problems: () => readonly string[]
}

export interface AccessProviderHarness {
  /** An account with one keypad (that holds our own codes and, if the account has them, foreign ones). */
  readonly withKeypad: () => Promise<AccessProviderSetup>
  /** An account where every call fails the way the vendor reports `kind`. */
  readonly failing: (kind: ProviderErrorKind) => Promise<AccessProviderSetup>
}

const FAILURE_KINDS: readonly ProviderErrorKind[] = [
  'hub_offline',
  'device_offline',
  'device_not_found',
  'unauthorized',
  'rate_limited',
  'network',
  'unknown',
]

const START = new Date('2026-12-10T14:00:00Z')
const END = new Date('2026-12-14T11:00:00Z')
const SECRET_PIN = '73920584'
const NAME = `${OWN_CODE_PREFIX}d-abc-1`

const request = (
  over: Partial<Parameters<AccessProvider['createCode']>[1]> = {},
) => ({
  name: NAME,
  pin: SECRET_PIN,
  startsAt: START,
  endsAt: END,
  ...over,
})

type Operation = (
  setup: AccessProviderSetup,
) => ReturnType<
  | AccessProvider['listCodes']
  | AccessProvider['createCode']
  | AccessProvider['deleteCode']
  | AccessProvider['getBattery']
>

const OPERATIONS: ReadonlyArray<readonly [string, Operation]> = [
  ['listCodes', (s) => s.provider.listCodes()],
  ['createCode', (s) => s.provider.createCode(s.keypad, request())],
  ['deleteCode', (s) => s.provider.deleteCode(s.keypad, '3')],
  ['getBattery', (s) => s.provider.getBattery(s.keypad)],
]

export function accessProviderContract(
  name: string,
  harness: AccessProviderHarness,
): void {
  describe(`AccessProvider contract: ${name}`, () => {
    test('listCodes returns each keypad with its codes: string ids, a known status, a PIN or null', async () => {
      const setup = await harness.withKeypad()

      const listed = await setup.provider.listCodes()

      expect(listed.ok).toBe(true)
      if (!listed.ok) return
      const codes = listed.value.get(setup.keypad)
      expect(codes).toBeDefined()
      for (const code of codes ?? []) {
        expect(code.id).toMatch(/^[0-9]+$/)
        expect(code.name).not.toBe('')
        expect(['normal', 'expired']).toContain(code.status)
        expect(code.pin === null || /^[0-9]{6,12}$/.test(code.pin)).toBe(true)
      }
      expect(setup.problems()).toEqual([])
    })

    test('only a code with our prefix lists its PIN', async () => {
      const setup = await harness.withKeypad()

      const listed = await setup.provider.listCodes()

      expect(listed.ok).toBe(true)
      if (!listed.ok) return
      const codes = [...listed.value.values()].flat()
      expect(codes.some((c) => c.name.startsWith(OWN_CODE_PREFIX))).toBe(true)
      expect(codes.some((c) => !c.name.startsWith(OWN_CODE_PREFIX))).toBe(true)
      for (const code of codes) {
        if (!code.name.startsWith(OWN_CODE_PREFIX)) expect(code.pin).toBeNull()
      }
    })

    test('listing is a read: twice gives the same answer', async () => {
      const setup = await harness.withKeypad()

      const first = await setup.provider.listCodes()
      const second = await setup.provider.listCodes()

      expect(second).toEqual(first)
    })

    test('createCode and deleteCode on a known keypad succeed with no value', async () => {
      const setup = await harness.withKeypad()

      expect(await setup.provider.createCode(setup.keypad, request())).toEqual({
        ok: true,
        value: undefined,
      })
      expect(await setup.provider.deleteCode(setup.keypad, '3')).toEqual({
        ok: true,
        value: undefined,
      })
      expect(setup.problems()).toEqual([])
    })

    test('getBattery gives a percentage, or null when the device reports none', async () => {
      const setup = await harness.withKeypad()

      const battery = await setup.provider.getBattery(setup.keypad)

      expect(battery.ok).toBe(true)
      if (!battery.ok) return
      expect(
        battery.value === null || (battery.value >= 0 && battery.value <= 100),
      ).toBe(true)
    })

    describe('a request the vendor would refuse is refused before it is sent', () => {
      test.each([
        ['a PIN that is too short', request({ pin: '1234' })],
        ['a PIN with letters', request({ pin: '12ab56' })],
        ['a name that is empty', request({ name: '' })],
        ['a name over 64 characters', request({ name: 'n'.repeat(65) })],
        ['a window that ends where it starts', request({ endsAt: START })],
        [
          'a window that ends before it starts',
          request({ endsAt: new Date(0) }),
        ],
      ])('createCode with %s is unknown', async (_label, bad) => {
        const setup = await harness.withKeypad()

        const result = await setup.provider.createCode(setup.keypad, bad)

        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error.kind).toBe('unknown')
        expect(JSON.stringify(result)).not.toContain(bad.pin)
      })

      test.each(['', 'a/b', 'a b', '../x', 'x'.repeat(65)])(
        'a device id of %j looks like a missing device, for every call',
        async (device) => {
          const setup = await harness.withKeypad()

          const results = await Promise.all([
            setup.provider.createCode(device, request()),
            setup.provider.deleteCode(device, '3'),
            setup.provider.getBattery(device),
          ])

          for (const result of results) {
            expect(result.ok).toBe(false)
            if (!result.ok) expect(result.error.kind).toBe('device_not_found')
          }
        },
      )

      test.each(['', 'abc', '3.5', '-1', '1234567890'])(
        'deleteCode with the key id %j is unknown',
        async (id) => {
          const setup = await harness.withKeypad()

          const result = await setup.provider.deleteCode(setup.keypad, id)

          expect(result.ok).toBe(false)
          if (!result.ok) expect(result.error.kind).toBe('unknown')
        },
      )
    })

    describe('a vendor failure comes back as the port error, never as a throw, and holds no PIN', () => {
      test.each(
        FAILURE_KINDS.flatMap((kind) =>
          OPERATIONS.map(([operation, run]) => [kind, operation, run] as const),
        ),
      )('%s from %s', async (kind, _operation, run) => {
        const setup = await harness.failing(kind)

        const result = await run(setup)

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.kind).toBe(kind)
        expect(result.error.detail).not.toBe('')
        expect(result.error.detail).not.toContain(SECRET_PIN)
        expect(setup.problems()).toEqual([])
      })
    })
  })
}
