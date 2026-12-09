// Shared set-up of the reconcileAccess database tests (reconcile-access*.db.test.ts): the deps builder and the fake
// keypads. Test support only; nothing in the app imports this file.
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import type { FakeAccessProvider } from '#/integrations/fakes/access-provider'
import type { AccessProvider } from '#/modules/access'
import {
  DEV_A10,
  PREFIX,
  SETTINGS,
  TIMES,
  cipher,
  db,
  sequenceRandom,
} from './access-flows.test-support'
import type { ReconcileAccessDeps } from './reconcile-access'

export function depsAt(
  provider: FakeAccessProvider,
  now: Date,
  over: Partial<ReconcileAccessDeps> = {},
): ReconcileAccessDeps {
  return {
    db,
    cipher,
    provider,
    now: () => now,
    settings: SETTINGS,
    stayTimes: TIMES,
    prefix: PREFIX,
    random: sequenceRandom('4829157'),
    ...over,
  }
}

export const keypads = (...devices: string[]) =>
  createFakeAccessProvider({
    keypads: Object.fromEntries(devices.map((d) => [d, []])),
  })
/** The fake keypad, but createCode lands the code and then reports `kind` (a timeout or 5xx after delivery). */
export function landsButFails(
  fake: FakeAccessProvider,
  kind: 'network' | 'unknown' = 'network',
  times = Number.POSITIVE_INFINITY,
): AccessProvider {
  let left = times
  return {
    ...fake,
    createCode: async (device, code) => {
      const result = await fake.createCode(device, code)
      if (left <= 0) return result
      left -= 1
      return {
        ok: false,
        error:
          kind === 'network'
            ? FAKE_PROVIDER_ERRORS.network
            : { kind: 'unknown', detail: 'fake unknown' },
      }
    },
  }
}

export const createCalls = (provider: FakeAccessProvider) =>
  provider.calls.filter((c) => c.method === 'createCode')

export async function keypadNames(provider: FakeAccessProvider) {
  const listed = await provider.listCodes()
  if (!listed.ok) throw new Error('list failed')
  return (listed.value.get(DEV_A10) ?? []).map((c) => c.name)
}
