import { describe, expect, test } from 'vitest'
import type { ProviderCode, ProviderCodeRequest } from '#/modules/access'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from './access-provider'

const DOOR_A = 'KEYPAD-A'
const DOOR_B = 'KEYPAD-B'
const OWNER_CODE: ProviderCode = {
  id: '1',
  name: 'Cleaner',
  status: 'normal',
  pin: '11223344',
}
const REQUEST: ProviderCodeRequest = {
  name: 'aptm-d-abc-1',
  pin: '48213597',
  startsAt: new Date('2026-12-10T12:00:00Z'),
  endsAt: new Date('2026-12-14T09:00:00Z'),
}

async function codesOf(
  fake: ReturnType<typeof createFakeAccessProvider>,
  device: string,
): Promise<readonly ProviderCode[] | undefined> {
  const result = await fake.listCodes()
  if (!result.ok) throw new Error('list failed')
  return result.value.get(device)
}

describe('createFakeAccessProvider', () => {
  test('lists every keypad with its codes, an empty list for a keypad without codes', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [OWNER_CODE], [DOOR_B]: [] },
    })

    const result = await fake.listCodes()

    expect(result.ok && [...result.value.entries()]).toEqual([
      [DOOR_A, [OWNER_CODE]],
      [DOOR_B, []],
    ])
  })

  test('a created code lands on the next list by default, with a new string id', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [OWNER_CODE] },
    })

    expect(await fake.createCode(DOOR_A, REQUEST)).toEqual({
      ok: true,
      value: undefined,
    })

    expect(await codesOf(fake, DOOR_A)).toEqual([
      OWNER_CODE,
      { id: '2', name: REQUEST.name, status: 'normal', pin: REQUEST.pin },
    ])
  })

  test('with landAfterLists N a code is missing from the first N lists (async keypad)', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [] },
      landAfterLists: 2,
    })
    await fake.createCode(DOOR_A, REQUEST)

    const seen = [
      (await codesOf(fake, DOOR_A))?.length,
      (await codesOf(fake, DOOR_A))?.length,
      (await codesOf(fake, DOOR_A))?.length,
    ]

    expect(seen).toEqual([0, 0, 1])
  })

  test('dropNextCreate accepts the command but the code never lands', async () => {
    const fake = createFakeAccessProvider({ keypads: { [DOOR_A]: [] } })
    fake.dropNextCreate()

    expect((await fake.createCode(DOOR_A, REQUEST)).ok).toBe(true)
    expect(await codesOf(fake, DOOR_A)).toEqual([])
    await fake.createCode(DOOR_A, REQUEST)
    expect(await codesOf(fake, DOOR_A)).toHaveLength(1)
  })

  test('createCode on an unknown keypad is device_not_found', async () => {
    const fake = createFakeAccessProvider()

    expect(await fake.createCode('nope', REQUEST)).toEqual({
      ok: false,
      error: FAKE_PROVIDER_ERRORS.deviceNotFound,
    })
  })

  test('deleteCode removes the code by id; an unknown id is still "sent"', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [OWNER_CODE] },
    })

    expect((await fake.deleteCode(DOOR_A, '99')).ok).toBe(true)
    expect(await fake.deleteCode(DOOR_A, '1')).toEqual({
      ok: true,
      value: undefined,
    })
    expect(await codesOf(fake, DOOR_A)).toEqual([])
  })

  test('with deletesStick a delete reports success and the code stays (decision 66)', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [OWNER_CODE] },
      deletesStick: true,
    })

    expect((await fake.deleteCode(DOOR_A, '1')).ok).toBe(true)
    expect(await codesOf(fake, DOOR_A)).toEqual([OWNER_CODE])
  })

  test('setPin scripts a PIN mismatch or an undecryptable PIN', async () => {
    const fake = createFakeAccessProvider({ keypads: { [DOOR_A]: [] } })
    await fake.createCode(DOOR_A, REQUEST)

    fake.setPin(DOOR_A, REQUEST.name, '99999999')
    const mismatch = (await codesOf(fake, DOOR_A))?.[0]?.pin
    fake.setPin(DOOR_A, REQUEST.name, null)
    const unreadable = (await codesOf(fake, DOOR_A))?.[0]?.pin

    expect([mismatch, unreadable]).toEqual(['99999999', null])
  })

  test('setPin also applies to a created code that has not landed yet', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [] },
      landAfterLists: 1,
    })
    await fake.createCode(DOOR_A, REQUEST)
    fake.setPin(DOOR_A, REQUEST.name, '99999999')

    await fake.listCodes()

    expect((await codesOf(fake, DOOR_A))?.[0]?.pin).toBe('99999999')
  })

  test('expireCode marks a listed code expired', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [OWNER_CODE] },
    })

    fake.expireCode(DOOR_A, 'Cleaner')

    expect((await codesOf(fake, DOOR_A))?.[0]?.status).toBe('expired')
  })

  test('removeKeypad makes a keypad disappear from the list (device missing)', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [OWNER_CODE], [DOOR_B]: [] },
    })

    fake.removeKeypad(DOOR_A)

    const result = await fake.listCodes()
    expect(result.ok && [...result.value.keys()]).toEqual([DOOR_B])
    expect(await fake.createCode(DOOR_A, REQUEST)).toEqual({
      ok: false,
      error: FAKE_PROVIDER_ERRORS.deviceNotFound,
    })
  })

  test('failNext fails only the next call of that method, in order', async () => {
    const fake = createFakeAccessProvider({ keypads: { [DOOR_A]: [] } })
    fake.failNext('listCodes', FAKE_PROVIDER_ERRORS.hubOffline)
    fake.failNext('listCodes', FAKE_PROVIDER_ERRORS.network)

    const results = [
      await fake.listCodes(),
      await fake.listCodes(),
      await fake.listCodes(),
    ]

    expect(
      results.map((result) => (result.ok ? 'ok' : result.error.kind)),
    ).toEqual(['hub_offline', 'network', 'ok'])
    expect((await fake.createCode(DOOR_A, REQUEST)).ok).toBe(true)
  })

  test('a failed createCode does not create a code', async () => {
    const fake = createFakeAccessProvider({ keypads: { [DOOR_A]: [] } })
    fake.failNext('createCode', FAKE_PROVIDER_ERRORS.deviceOffline)

    expect(await fake.createCode(DOOR_A, REQUEST)).toEqual({
      ok: false,
      error: FAKE_PROVIDER_ERRORS.deviceOffline,
    })
    expect(await codesOf(fake, DOOR_A)).toEqual([])
  })

  test('failAlways fails every method until succeedAgain (hub offline)', async () => {
    const fake = createFakeAccessProvider({ keypads: { [DOOR_A]: [] } })
    fake.failAlways(FAKE_PROVIDER_ERRORS.hubOffline)

    const failed = [
      await fake.listCodes(),
      await fake.createCode(DOOR_A, REQUEST),
      await fake.deleteCode(DOOR_A, '1'),
      await fake.getBattery(DOOR_A),
    ]
    fake.succeedAgain()

    expect(failed.every((result) => !result.ok)).toBe(true)
    expect((await fake.listCodes()).ok).toBe(true)
  })

  test('getBattery: scripted value, null for a keypad without one, not found otherwise', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [] },
      batteries: { LOCK: 15 },
    })

    expect(await fake.getBattery('LOCK')).toEqual({ ok: true, value: 15 })
    expect(await fake.getBattery(DOOR_A)).toEqual({ ok: true, value: null })
    expect(await fake.getBattery('nope')).toEqual({
      ok: false,
      error: FAKE_PROVIDER_ERRORS.deviceNotFound,
    })
  })

  test('records every call in order, failed or not', async () => {
    const fake = createFakeAccessProvider({ keypads: { [DOOR_A]: [] } })
    fake.failNext('deleteCode', FAKE_PROVIDER_ERRORS.network)

    await fake.listCodes()
    await fake.createCode(DOOR_A, REQUEST)
    await fake.deleteCode(DOOR_A, '7')
    await fake.getBattery(DOOR_A)

    expect(fake.calls).toEqual([
      { method: 'listCodes' },
      { method: 'createCode', device: DOOR_A, request: REQUEST },
      { method: 'deleteCode', device: DOOR_A, providerCodeId: '7' },
      { method: 'getBattery', device: DOOR_A },
    ])
  })

  test('the returned lists are snapshots: later changes do not alter them', async () => {
    const fake = createFakeAccessProvider({
      keypads: { [DOOR_A]: [OWNER_CODE] },
    })
    const before = await codesOf(fake, DOOR_A)

    await fake.deleteCode(DOOR_A, '1')

    expect(before).toEqual([OWNER_CODE])
  })

  test('the options passed in are not changed', async () => {
    const keypads = { [DOOR_A]: [OWNER_CODE] }
    const fake = createFakeAccessProvider({ keypads })

    await fake.createCode(DOOR_A, REQUEST)
    await fake.listCodes()
    fake.expireCode(DOOR_A, 'Cleaner')

    expect(keypads).toEqual({ [DOOR_A]: [OWNER_CODE] })
  })
})
