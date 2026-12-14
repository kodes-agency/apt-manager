// The ЕСТИ export against a real Postgres with the real planner, registration repo and CSV channel: the first file
// of a stay, nothing new on a re-export, a guest added later, UPD/DEL after submit, discard and export again, a room
// move, a refused batch that leaves nothing half-done, a default price change, two exports at once, and no personal
// value in any log line.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { ESTI_CSV_HEADER, createEstiCsvChannel } from '#/integrations/esti-csv'
import type { RegistrationChannel } from '#/modules/registration'
import {
  discardEstiBatch,
  listCorrectionsDue,
  markEstiBatchSubmitted,
} from './esti-batch-admin'
import {
  A10_ID,
  A10_PLACE,
  A11_ID,
  A11_PLACE,
  ANNA,
  ARRIVAL_EVENING,
  IVAN,
  LUCA,
  NEXT_EVENING,
  PERSONAL_VALUES,
  addConfirmedGuest,
  auditActions,
  captureLogs,
  countRows,
  dataLines,
  db,
  exportDepsAt,
  insertStay,
  planDepsAt,
  resetTables,
  rowsOf,
  setApartment,
  setStay,
  settleRegistrations,
} from './esti-flows.test-support'
import { exportEsti } from './export-esti'
import type { EstiExport, ExportEstiDeps } from './export-esti'

beforeEach(resetTables)
afterAll(async () => {
  // Leave nothing behind for the next file.
  await resetTables()
  await db.$client.end()
})

async function exported(
  apartmentId: string,
  deps: ExportEstiDeps,
): Promise<EstiExport> {
  const result = await exportEsti({ apartmentId }, deps)
  if (!result.ok) throw new Error(`export failed: ${result.error.kind}`)
  return result.value
}

/** A confirmed A10 stay (10–12 Jan 2027) with Ivan and Anna. */
async function stayWithTwoGuests(): Promise<string> {
  const stayId = await insertStay()
  await addConfirmedGuest(stayId, IVAN)
  await addConfirmedGuest(stayId, ANNA)
  return stayId
}

/** Exports the stay's rows and marks the batch submitted. */
async function exportAndSubmit(
  apartmentId: string,
  deps: ExportEstiDeps,
): Promise<EstiExport> {
  const file = await exported(apartmentId, deps)
  const submitted = await markEstiBatchSubmitted(
    { batchId: file.batchId },
    deps,
  )
  expect(submitted.ok).toBe(true)
  return file
}

describe('first export', () => {
  test('a confirmed stay with two guests gives one file with two NEW rows', async () => {
    const stayId = await stayWithTwoGuests()

    const file = await exported(A10_ID, exportDepsAt(ARRIVAL_EVENING))

    expect(file.filename).toMatch(/^esti-A10-2027-01-10-[0-9a-f]{12}\.csv$/)
    expect(file.body.startsWith('\uFEFF')).toBe(true)
    expect(file.body.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe(
      ESTI_CSV_HEADER,
    )
    const lines = dataLines(file.body)
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(line).toContain('NEW')
      expect(line).toContain(A10_PLACE)
      expect(line).toContain('10.01.2027 15:00')
      expect(line).toContain('12.01.2027 11:00')
      expect(line).toContain('120.00')
    }
    expect(lines.join('\n')).toContain('Тестов')
    expect(lines.join('\n')).toContain('Probefrau')
    expect(file).toMatchObject({
      rowCount: 2,
      counts: { NEW: 2, UPD: 0, DEL: 0 },
      moreFiles: 0,
    })
    const rows = await rowsOf(stayId)
    expect(rows.map((r) => [r.action, r.status, r.batchId])).toEqual([
      ['NEW', 'exported', file.batchId],
      ['NEW', 'exported', file.batchId],
    ])
    expect(await auditActions()).toEqual(['esti_exported'])
  })

  test('a re-export finds nothing new and adds no row', async () => {
    await stayWithTwoGuests()
    const deps = exportDepsAt(ARRIVAL_EVENING)
    await exported(A10_ID, deps)

    const again = await exportEsti({ apartmentId: A10_ID }, deps)

    expect(again).toEqual({
      ok: false,
      error: {
        kind: 'nothing_to_export',
        correctionsDue: 0,
        waitingForArrival: 0,
      },
    })
    expect(await countRows('registration')).toBe(2)
    expect(await countRows('registration_batch')).toBe(1)
  })

  test('a guest who checked in ahead waits for the arrival day', async () => {
    await stayWithTwoGuests()

    const early = await exportEsti(
      { apartmentId: A10_ID },
      exportDepsAt(new Date('2027-01-08T10:00:00Z')),
    )

    expect(early).toEqual({
      ok: false,
      error: {
        kind: 'nothing_to_export',
        correctionsDue: 0,
        waitingForArrival: 2,
      },
    })
    expect(await countRows('registration_batch')).toBe(0)
  })

  test('the other apartment has nothing to export', async () => {
    await stayWithTwoGuests()
    const result = await exportEsti(
      { apartmentId: A11_ID },
      exportDepsAt(ARRIVAL_EVENING),
    )
    expect(result.ok).toBe(false)
    expect(
      await exportEsti(
        { apartmentId: '019b0000-0000-7000-8000-0000000000ff' },
        exportDepsAt(ARRIVAL_EVENING),
      ),
    ).toEqual({ ok: false, error: { kind: 'apartment_not_found' } })
  })
})

describe('changes after export', () => {
  test('a guest added later gets its own NEW row with its own dates', async () => {
    const stayId = await stayWithTwoGuests()
    await exportAndSubmit(A10_ID, exportDepsAt(ARRIVAL_EVENING))
    await addConfirmedGuest(stayId, LUCA, {
      arrivalOn: '2027-01-11',
      departureOn: '2027-01-12',
    })

    const file = await exported(A10_ID, exportDepsAt(NEXT_EVENING))

    const lines = dataLines(file.body)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('Esempiano')
    expect(lines[0]).toContain('11.01.2027 15:00')
    expect(lines[0]).toContain('12.01.2027 11:00')
    expect(file.counts).toEqual({ NEW: 1, UPD: 0, DEL: 0 })
  })

  test('a date change after submit gives UPD rows for the same entries', async () => {
    const stayId = await stayWithTwoGuests()
    await exportAndSubmit(A10_ID, exportDepsAt(ARRIVAL_EVENING))
    const uins = (await rowsOf(stayId)).map((r) => r.registerUin)
    await setStay(stayId, { departureOn: '2027-01-13' })

    const listed = await exportEsti(
      { apartmentId: A10_ID },
      exportDepsAt(NEXT_EVENING),
    )
    expect(listed).toEqual({
      ok: false,
      error: {
        kind: 'nothing_to_export',
        correctionsDue: 2,
        waitingForArrival: 0,
      },
    })
    const due = await listCorrectionsDue({
      ...planDepsAt(NEXT_EVENING),
      correctionsInCsv: false,
    })
    expect(due.map((d) => [d.action, d.registerUin]).sort()).toEqual(
      uins.map((uin) => ['UPD', uin]).sort(),
    )

    const file = await exported(
      A10_ID,
      exportDepsAt(NEXT_EVENING, { correctionsInCsv: true }),
    )
    const lines = dataLines(file.body)
    expect(file.counts).toEqual({ NEW: 0, UPD: 2, DEL: 0 })
    for (const line of lines) expect(line).toContain('13.01.2027 11:00')
    for (const uin of uins) expect(file.body).toContain(uin)
  })

  test('a cancellation after submit gives DEL rows', async () => {
    const stayId = await stayWithTwoGuests()
    await exportAndSubmit(A10_ID, exportDepsAt(ARRIVAL_EVENING))
    await setStay(stayId, { cancelled: true })

    const file = await exported(
      A10_ID,
      exportDepsAt(NEXT_EVENING, { correctionsInCsv: true }),
    )

    expect(file.counts).toEqual({ NEW: 0, UPD: 0, DEL: 2 })
    for (const line of dataLines(file.body)) {
      expect(line).toContain('DEL')
      expect(line).toContain('10.01.2027 15:00')
    }
  })

  test('a cancellation before export voids the rows and exports nothing', async () => {
    const stayId = await stayWithTwoGuests()
    await settleRegistrations({ stayId }, planDepsAt(ARRIVAL_EVENING))
    await setStay(stayId, { cancelled: true })

    const result = await exportEsti(
      { apartmentId: A10_ID },
      exportDepsAt(ARRIVAL_EVENING, { correctionsInCsv: true }),
    )

    expect(result.ok).toBe(false)
    expect((await rowsOf(stayId)).map((r) => r.status)).toEqual([
      'void',
      'void',
    ])
  })

  test('a settings default price change after export gives no UPD; an override does', async () => {
    const stayId = await stayWithTwoGuests()
    await exportAndSubmit(A10_ID, exportDepsAt(ARRIVAL_EVENING))
    await setApartment(A10_ID, { price: '150.00' })
    const deps = exportDepsAt(NEXT_EVENING, { correctionsInCsv: true })

    const plan = await settleRegistrations({ stayId }, deps)
    expect(plan.ok && plan.value.added).toBe(0)
    expect((await exportEsti({ apartmentId: A10_ID }, deps)).ok).toBe(false)

    await setStay(stayId, { priceOverride: '95.00' })
    const file = await exported(A10_ID, deps)
    expect(file.counts).toEqual({ NEW: 0, UPD: 2, DEL: 0 })
    for (const line of dataLines(file.body)) expect(line).toContain('95.00')
  })

  test('a room move after submit gives DEL at the old place and NEW at the new one', async () => {
    const stayId = await stayWithTwoGuests()
    await exportAndSubmit(A10_ID, exportDepsAt(ARRIVAL_EVENING))
    await setStay(stayId, { apartmentId: A11_ID })
    const deps = exportDepsAt(NEXT_EVENING, { correctionsInCsv: true })

    const a11 = await exported(A11_ID, deps)
    const a10 = await exported(A10_ID, deps)

    expect(a11.filename).toMatch(/^esti-A11-/)
    expect(a11.counts).toEqual({ NEW: 2, UPD: 0, DEL: 0 })
    for (const line of dataLines(a11.body)) {
      expect(line).toContain(A11_PLACE)
      expect(line).toContain('110.00')
    }
    expect(a10.counts).toEqual({ NEW: 0, UPD: 0, DEL: 2 })
    for (const line of dataLines(a10.body)) expect(line).toContain(A10_PLACE)
  })
})

describe('discard', () => {
  test('a discarded batch loses nothing: the same rows go in the next file', async () => {
    const stayId = await stayWithTwoGuests()
    const deps = exportDepsAt(ARRIVAL_EVENING)
    const first = await exported(A10_ID, deps)
    const ids = (await rowsOf(stayId)).map((r) => r.id)

    const discarded = await discardEstiBatch({ batchId: first.batchId }, deps)
    expect(discarded.ok && discarded.value.discardedAt).toEqual(ARRIVAL_EVENING)
    expect((await rowsOf(stayId)).map((r) => [r.status, r.batchId])).toEqual([
      ['pending', null],
      ['pending', null],
    ])

    const second = await exported(A10_ID, deps)
    expect(second.batchId).not.toBe(first.batchId)
    expect(dataLines(second.body)).toEqual(dataLines(first.body))
    const rows = await rowsOf(stayId)
    expect(rows.map((r) => r.id)).toEqual(ids)
    expect(rows.every((r) => r.batchId === second.batchId)).toBe(true)
    expect(await auditActions()).toEqual([
      'esti_exported',
      'esti_batch_discarded',
      'esti_exported',
    ])
  })
})

/** The real CSV channel, handed a batch whose first document number starts like a formula. */
function channelWithFormula(): RegistrationChannel {
  const real = createEstiCsvChannel()
  return {
    mode: 'manual_file',
    deliver: (batch) =>
      real.deliver({
        ...batch,
        rows: batch.rows.map((row, index) =>
          index === 0
            ? {
                ...row,
                content: { ...row.content, identityDocumentNumber: '=1+1' },
              }
            : row,
        ),
      }),
  }
}

describe('refusals', () => {
  test('a batch the channel refuses leaves nothing half-done', async () => {
    const stayId = await stayWithTwoGuests()

    const refused = await exportEsti(
      { apartmentId: A10_ID },
      exportDepsAt(ARRIVAL_EVENING, { channel: channelWithFormula() }),
    )

    expect(refused).toEqual({
      ok: false,
      error: {
        kind: 'channel_refused',
        reason: 'invalid_batch',
        detail: expect.stringContaining('IdentityDocumentNumber'),
      },
    })
    expect(JSON.stringify(refused)).not.toContain('=1+1')
    expect(await countRows('registration_batch')).toBe(0)
    expect(await countRows('registration')).toBe(0)
    expect(await auditActions()).toEqual([])

    const retried = await exported(A10_ID, exportDepsAt(ARRIVAL_EVENING))
    expect(retried.rowCount).toBe(2)
    expect((await rowsOf(stayId)).every((r) => r.status === 'exported')).toBe(
      true,
    )
  })

  test('a guest whose name starts like a formula is blocked; the others are exported', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const bad = await addConfirmedGuest(stayId, {
      ...ANNA,
      firstName: '=HYPERLINK("x")',
    })

    const plan = await settleRegistrations(
      { stayId },
      planDepsAt(ARRIVAL_EVENING),
    )
    const file = await exported(A10_ID, exportDepsAt(ARRIVAL_EVENING))

    expect(plan.ok && plan.value.stays[0].blockers).toEqual([
      {
        guestId: bad,
        apartmentId: A10_ID,
        kind: 'invalid_value',
        field: 'firstName',
      },
    ])
    expect(file.rowCount).toBe(1)
    expect(file.body).not.toContain('HYPERLINK')
  })
})

describe('concurrency', () => {
  test('exports of the same place at once never report a row twice', async () => {
    const deps = exportDepsAt(ARRIVAL_EVENING)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const stayId = await stayWithTwoGuests()
      // Warm the pool so the runs really overlap.
      await Promise.all([1, 2, 3].map(() => db.execute(sql`select 1`)))

      const results = await Promise.all(
        [1, 2, 3].map(() => exportEsti({ apartmentId: A10_ID }, deps)),
      )

      expect(results.filter((r) => r.ok)).toHaveLength(1)
      expect(results.filter((r) => !r.ok)).toEqual([
        expect.objectContaining({
          error: expect.objectContaining({ kind: 'nothing_to_export' }),
        }),
        expect.objectContaining({
          error: expect.objectContaining({ kind: 'nothing_to_export' }),
        }),
      ])
      expect((await rowsOf(stayId)).map((r) => [r.action, r.status])).toEqual([
        ['NEW', 'exported'],
        ['NEW', 'exported'],
      ])
    }
    expect(await countRows('registration')).toBe(6)
    expect(await countRows('registration_batch')).toBe(3)
  })
})

describe('logs', () => {
  test('no personal value reaches a log line or an error', async () => {
    let outcomes: readonly unknown[] = []
    const logs = await captureLogs(async () => {
      const stayId = await stayWithTwoGuests()
      const deps = exportDepsAt(ARRIVAL_EVENING)
      const refused = await exportEsti(
        { apartmentId: A10_ID },
        exportDepsAt(ARRIVAL_EVENING, { channel: channelWithFormula() }),
      )
      const first = await exported(A10_ID, deps)
      const discarded = await discardEstiBatch({ batchId: first.batchId }, deps)
      const second = await exported(A10_ID, deps)
      await markEstiBatchSubmitted({ batchId: second.batchId }, deps)
      await setStay(stayId, { cancelled: true })
      const plan = await settleRegistrations({ stayId }, deps)
      const due = await listCorrectionsDue({ ...deps, correctionsInCsv: false })
      outcomes = [refused, discarded, plan, due]
    })

    expect(logs).toContain('esti_exported')
    expect(logs).toContain('esti_export_refused')
    for (const value of [...PERSONAL_VALUES, '=1+1']) {
      expect(logs).not.toContain(value)
      expect(JSON.stringify(outcomes)).not.toContain(value)
    }
  })
})
