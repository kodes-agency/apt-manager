// The ЕСТИ page's work against a real Postgres: waiting rows per apartment, the export with its exact file bytes,
// batch actions, corrections due, and no personal value in the page data or in the log.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  A10_ID,
  A11_ID,
  ANNA,
  ARRIVAL_EVENING,
  IVAN,
  PERSONAL_VALUES,
  addConfirmedGuest,
  captureLogs,
  db,
  insertStay,
  resetTables,
  setStay,
} from '#/flows/esti-flows.test-support'
import {
  putSetting,
  putStayTimes,
  resetJobTables,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import { lockRegistrations } from '#/flows/plan-registrations'
import {
  correctionDoneForOwner,
  discardForOwner,
  estiIdForOwner,
  exportForOwner,
  loadEstiPage,
  markSubmittedForOwner,
} from './esti-work'
import type { EstiOwnerDeps, ExportOutcome } from './esti-work'

function ownerDeps(now: Date = ARRIVAL_EVENING): EstiOwnerDeps {
  return { services: testServices(now).services }
}

async function fileOf(
  deps: EstiOwnerDeps,
  apartmentId: string,
): Promise<Extract<ExportOutcome, { kind: 'file' }>> {
  const outcome = await exportForOwner(deps, apartmentId)
  if (outcome.kind !== 'file') throw new Error(`no file: ${outcome.kind}`)
  return outcome
}

beforeEach(async () => {
  await resetJobTables()
  await resetTables()
  await putStayTimes()
})
afterAll(async () => {
  await resetJobTables()
  await resetTables()
  await db.$client.end()
})

describe('loadEstiPage', () => {
  test('is empty with no stays, and lists both apartments', async () => {
    const view = await loadEstiPage(ownerDeps())

    expect(view.apartments.map((a) => a.code)).toEqual(['A10', 'A11'])
    expect(view.openBatches).toEqual([])
    expect(view.corrections).toEqual([])
    expect(view.correctionsInCsv).toBe(false)
  })

  test('counts the waiting rows per apartment', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    await addConfirmedGuest(stayId, ANNA)

    const view = await loadEstiPage(ownerDeps())

    const a10 = view.apartments.find((a) => a.id === A10_ID)
    const a11 = view.apartments.find((a) => a.id === A11_ID)
    expect(a10).toMatchObject({ waitingNew: 2, waitingUpd: 0, waitingDel: 0 })
    expect(a11).toMatchObject({ waitingNew: 0 })
  })

  test('holds no personal value beyond the masked name (first name and initial, as on the stay page)', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)
    await setStay(stayId, { departureOn: '2027-01-13' })

    const view = JSON.stringify(await loadEstiPage(deps))

    for (const value of PERSONAL_VALUES.filter((v) => v !== IVAN.firstName))
      expect(view).not.toContain(value)
    expect(view).toContain('Иван Т.')
  })

  test('"waiting" counts only rows the export would carry', async () => {
    const early = await insertStay({
      arrivalOn: '2027-01-12',
      departureOn: '2027-01-14',
    })
    await addConfirmedGuest(early, ANNA)
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)
    const [batch] = (await loadEstiPage(deps)).openBatches
    await markSubmittedForOwner(deps.services, batch.id)
    await setStay(stayId, { departureOn: '2027-01-13' })

    const off = (await loadEstiPage(deps)).apartments.find(
      (a) => a.id === A10_ID,
    )
    expect(off).toMatchObject({
      waitingNew: 0,
      waitingUpd: 0,
      waitingDel: 0,
      waitingForArrival: 1,
    })
    await putSetting('esti.corrections_in_csv', true)
    const on = (await loadEstiPage(deps)).apartments.find(
      (a) => a.id === A10_ID,
    )
    expect(on).toMatchObject({ waitingNew: 0, waitingUpd: 1 })
  })

  test('plans on load whatever the corrections setting', async () => {
    await putSetting('esti.corrections_in_csv', true)
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)

    const view = await loadEstiPage(ownerDeps())

    expect(view.busy).toBe(false)
    expect(view.apartments.find((a) => a.id === A10_ID)?.waitingNew).toBe(1)
  })

  test('says busy when the registration lock stays taken', async () => {
    let release = (): void => undefined
    let taken = (): void => undefined
    const isTaken = new Promise<void>((resolve) => {
      taken = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockRegistrations(tx)
      taken()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isTaken

    const view = await loadEstiPage({
      ...ownerDeps(),
      lockWaitMs: 200,
    }).finally(() => release())
    await holder
    expect(view.busy).toBe(true)
    // Nothing unchecked is shown as if it were checked: no apartment counts, no corrections list.
    expect(view.apartments).toEqual([])
    expect(view.corrections).toEqual([])
  })
})

describe('exportForOwner', () => {
  test('gives the exact file: BOM, semicolons, CRLF, one row per guest', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    await addConfirmedGuest(stayId, ANNA)

    const file = await fileOf(ownerDeps(), A10_ID)

    expect(file.body.startsWith('﻿')).toBe(true)
    expect(file.body).toContain('\r\n')
    expect(file.body.split('\r\n')).toHaveLength(3)
    expect(file.body).toContain(';')
    expect(file).toMatchObject({ rowCount: 2, newRows: 2, updRows: 0 })
    expect(file.filename).toMatch(/^esti-A10-2027-01-10-.*\.csv$/)
  })

  test('lists the new batch as open, then marks it submitted into the history', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)

    const open = (await loadEstiPage(deps)).openBatches
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({
      apartmentCode: 'A10',
      rowCount: 1,
      state: 'open',
    })

    expect(await markSubmittedForOwner(deps.services, open[0].id)).toEqual({
      ok: true,
    })
    const after = await loadEstiPage(deps)
    expect(after.openBatches).toEqual([])
    expect(after.history[0]).toMatchObject({ state: 'submitted' })
  })

  test('discarding puts the rows back so the next export carries them', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)
    const [batch] = (await loadEstiPage(deps)).openBatches

    expect(await discardForOwner(deps.services, batch.id)).toEqual({
      ok: true,
    })

    expect((await loadEstiPage(deps)).history[0]).toMatchObject({
      state: 'discarded',
    })
    expect(await fileOf(deps, A10_ID)).toMatchObject({ rowCount: 1 })
  })

  test('answers nothing_to_export and refuses a second action on a finished batch', async () => {
    const deps = ownerDeps()
    expect(await exportForOwner(deps, A10_ID)).toMatchObject({
      kind: 'nothing_to_export',
    })
    expect(await exportForOwner(deps, 'not-an-apartment')).toEqual({
      kind: 'apartment_not_found',
    })

    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    await fileOf(deps, A10_ID)
    const [batch] = (await loadEstiPage(deps)).openBatches
    await markSubmittedForOwner(deps.services, batch.id)
    expect(await markSubmittedForOwner(deps.services, batch.id)).toEqual({
      ok: false,
      reason: 'already_submitted',
    })
  })

  test('logs no personal value while exporting', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const logs = await captureLogs(async () => {
      await fileOf(ownerDeps(), A10_ID)
      await loadEstiPage(ownerDeps())
    })

    for (const value of PERSONAL_VALUES) expect(logs).not.toContain(value)
  })
})

describe('corrections due', () => {
  test('a changed submitted stay lists an UPD; "done" clears it, and an unknown row is refused', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)
    const [batch] = (await loadEstiPage(deps)).openBatches
    await markSubmittedForOwner(deps.services, batch.id)
    await setStay(stayId, { departureOn: '2027-01-13' })

    const view = await loadEstiPage(deps)

    expect(view.corrections).toHaveLength(1)
    const [due] = view.corrections
    expect(due).toMatchObject({
      action: 'UPD',
      apartmentCode: 'A10',
      stayId,
      departureOn: '2027-01-13',
      guestName: 'Иван Т.',
      changedFields: ['departure_on'],
      estiRegistrationId: null,
    })
    expect(
      await correctionDoneForOwner(deps, {
        stayId,
        registrationId: due.registrationId,
      }),
    ).toEqual({ ok: true })
    expect((await loadEstiPage(deps)).corrections).toEqual([])
    expect(
      await correctionDoneForOwner(deps, { stayId, registrationId: 'nope' }),
    ).toMatchObject({ ok: false })
  })

  test('the list is empty while corrections go in the CSV', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)
    const [batch] = (await loadEstiPage(deps)).openBatches
    await markSubmittedForOwner(deps.services, batch.id)
    await setStay(stayId, { departureOn: '2027-01-13' })
    await putSetting('esti.corrections_in_csv', true)

    const view = await loadEstiPage(deps)

    expect(view.correctionsInCsv).toBe(true)
    expect(view.corrections).toEqual([])
  })
})

describe('batch rows and the ЕСТИ id', () => {
  test('each batch lists its rows with the masked guest name; the owner stores the id ЕСТИ shows', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)
    const [batch] = (await loadEstiPage(deps)).openBatches
    expect(batch.rows).toEqual([
      {
        registrationId: expect.any(String),
        action: 'NEW',
        guestName: 'Иван Т.',
        estiRegistrationId: null,
      },
    ])
    const [row] = batch.rows

    expect(
      await estiIdForOwner(deps.services, row.registrationId, 'R-42'),
    ).toEqual({ ok: true })
    await markSubmittedForOwner(deps.services, batch.id)
    const [done] = (await loadEstiPage(deps)).history
    expect(done.rows[0]?.estiRegistrationId).toBe('R-42')
    expect(
      await estiIdForOwner(deps.services, row.registrationId, '=1+1'),
    ).toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('a busy registration lock', () => {
  /** Holds the registration lock in its own transaction (an export or the 5-minute plan in flight) until released. */
  async function holdRegistrations(): Promise<() => Promise<void>> {
    let release = (): void => undefined
    let taken = (): void => undefined
    const isTaken = new Promise<void>((resolve) => {
      taken = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockRegistrations(tx)
      taken()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isTaken
    return async () => {
      release()
      await holder
    }
  }

  test('every ЕСТИ action answers busy and changes nothing', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = ownerDeps()
    await fileOf(deps, A10_ID)
    const [batch] = (await loadEstiPage(deps)).openBatches
    const registrationId = batch.rows[0]?.registrationId ?? ''
    const short = { ...deps, lockWaitMs: 200 }
    const shortServices = { ...deps.services, lockWaitMs: 200 }
    const busy = { ok: false, reason: 'busy' }

    const release = await holdRegistrations()
    try {
      expect(await exportForOwner(short, A10_ID)).toEqual({ kind: 'busy' })
      expect(await markSubmittedForOwner(shortServices, batch.id)).toEqual(busy)
      expect(await discardForOwner(shortServices, batch.id)).toEqual(busy)
      expect(
        await estiIdForOwner(shortServices, registrationId, 'ESTI-1'),
      ).toEqual(busy)
      expect(
        await correctionDoneForOwner(short, { stayId, registrationId }),
      ).toEqual(busy)
    } finally {
      await release()
    }
    const [still] = (await loadEstiPage(deps)).openBatches
    expect(still).toMatchObject({ id: batch.id, state: 'open' })
    expect(still.rows[0]?.estiRegistrationId).toBeNull()
  })
})
