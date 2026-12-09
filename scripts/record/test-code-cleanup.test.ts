// The clean-up after `record:switchbot --with-writes`: whatever happened in the round, the test code must not stay on
// a real door, and when it cannot be removed the owner is told which code to delete by hand.
import { describe, expect, test } from 'vitest'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import type { ProviderCode } from '#/modules/access'
import { removeTestCodes } from './test-code-cleanup'

const KEYPAD = 'C1A2B3C4D5E6'
const TEST_NAME = 'aptm-s-ctest-1'
const code = (id: string, name: string): ProviderCode => ({
  id,
  name,
  status: 'normal',
  pin: null,
})
const keypadWith = (...codes: ProviderCode[]) =>
  createFakeAccessProvider({ keypads: { [KEYPAD]: codes } })

describe('removeTestCodes', () => {
  test('deletes the test code left on the keypad and nothing else', async () => {
    const provider = keypadWith(
      code('3', 'aptm-s-d-abc-1'),
      code('7', TEST_NAME),
      code('4', 'Cleaner'),
    )

    const outcome = await removeTestCodes(provider, KEYPAD, TEST_NAME)

    expect(outcome).toEqual({ removed: [TEST_NAME], failed: [] })
    const listed = await provider.listCodes()
    expect(listed.ok && listed.value.get(KEYPAD)?.map((c) => c.name)).toEqual([
      'aptm-s-d-abc-1',
      'Cleaner',
    ])
  })

  test('finds nothing to do when the code never landed', async () => {
    const outcome = await removeTestCodes(
      keypadWith(code('3', 'aptm-s-d-abc-1')),
      KEYPAD,
      TEST_NAME,
    )
    expect(outcome).toEqual({ removed: [], failed: [] })
  })

  test('reports a delete that fails, naming the code', async () => {
    const provider = keypadWith(code('7', TEST_NAME))
    provider.failNext('deleteCode', FAKE_PROVIDER_ERRORS.hubOffline)

    const outcome = await removeTestCodes(provider, KEYPAD, TEST_NAME)

    expect(outcome).toEqual({
      removed: [],
      failed: [`${TEST_NAME}: delete failed (hub_offline)`],
    })
  })

  test('reports a key list it cannot read, naming the code', async () => {
    const provider = keypadWith(code('7', TEST_NAME))
    provider.failNext('listCodes', FAKE_PROVIDER_ERRORS.network)

    const outcome = await removeTestCodes(provider, KEYPAD, TEST_NAME)

    expect(outcome).toEqual({
      removed: [],
      failed: [`${TEST_NAME}: the key list could not be read (network)`],
    })
  })
})
