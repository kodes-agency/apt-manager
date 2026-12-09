// The guest-side check-in steps against a real Postgres: what validation refuses, and that no personal value reaches
// the logs during a whole check-in.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { listGuests } from '#/modules/check-in/index.server'
import {
  BG_LEAD,
  DE_ADULT,
  DE_CHILD,
  XK_ADULT,
  captureLogs,
  cipher,
  db,
  guestRows,
  insertStay,
  personalValuesIn,
  resetTables,
} from './check-in-flows.test-support'
import {
  acceptCheckInHouseRules,
  confirmCheckInGuest,
  saveGuestDraft,
  startCheckIn,
  submitCheckIn,
} from './submit-check-in'
import { deps, valueOf, addLead } from './submit-check-in.test-support'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('validation', () => {
  test('field errors name the field and a code, never the value submitted', async () => {
    const stayId = await insertStay()
    const bad = {
      ...BG_LEAD,
      firstName: 'Ivan',
      documentNumber: 'AA-12=SUM(1)',
      egn: '85030700',
      birthDate: '2031-01-01',
    }
    const saved = valueOf(
      await saveGuestDraft(
        {
          stayId,
          isLead: true,
          entryMethod: 'typed',
          identity: { ...bad, documentNumber: 'AA12' },
        },
        deps,
      ),
    )

    const structural = await saveGuestDraft(
      { stayId, guestId: saved.guest.id, entryMethod: 'typed', identity: bad },
      deps,
    )
    const confirm = await confirmCheckInGuest(
      {
        stayId,
        guestId: saved.guest.id,
        identity: { ...bad, documentNumber: 'AA12' },
      },
      deps,
    )

    expect(structural).toEqual({
      ok: false,
      error: {
        kind: 'invalid',
        issues: [{ field: 'documentNumber', code: 'document_number_invalid' }],
      },
    })
    expect(confirm.ok).toBe(false)
    if (confirm.ok || confirm.error.kind !== 'invalid')
      throw new Error('expected invalid')
    expect(confirm.error.issues).toEqual(
      expect.arrayContaining([
        { field: 'firstName', code: 'name_not_cyrillic' },
        { field: 'egn', code: 'egn_invalid' },
        { field: 'birthDate', code: 'birth_date_in_future' },
      ]),
    )
    const text = JSON.stringify([structural, confirm, saved])
    for (const value of [
      'Ivan',
      'AA-12',
      'SUM(1)',
      '85030700',
      '2031-01-01',
      'Петров',
    ]) {
      expect(text).not.toContain(value)
    }
    expect((await guestRows(stayId))[0]?.status).toBe('draft')
  })

  test('an ЕГН with a failed checksum is a warning only: the guest is confirmed', async () => {
    const stayId = await insertStay()
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, isLead: true, entryMethod: 'typed', identity: {} },
        deps,
      ),
    )

    const confirmed = valueOf(
      await confirmCheckInGuest(
        {
          stayId,
          guestId: draft.guest.id,
          identity: { ...BG_LEAD, egn: '8503070001' },
        },
        deps,
      ),
    )

    expect(confirmed.guest.status).toBe('confirmed')
    expect(confirmed.warnings).toEqual([
      { field: 'egn', code: 'egn_checksum_mismatch' },
    ])
  })

  test('a minor without a document is confirmed and stored as a minor', async () => {
    const stayId = await insertStay({ numChild: 1 })
    await addLead(stayId)
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: DE_CHILD },
        deps,
      ),
    )

    const confirmed = valueOf(
      await confirmCheckInGuest(
        { stayId, guestId: draft.guest.id, identity: DE_CHILD },
        deps,
      ),
    )

    expect(confirmed.guest).toMatchObject({
      status: 'confirmed',
      isMinor: true,
      citizenshipGroup: 'eea_ch',
    })
    expect((await guestRows(stayId))[1]).toMatchObject({
      is_minor: true,
      status: 'confirmed',
    })
  })

  test('the same document data is required of an adult', async () => {
    const stayId = await insertStay()
    const adult = { ...DE_CHILD, birthDate: '1990-01-01' }
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: adult },
        deps,
      ),
    )

    const result = await confirmCheckInGuest(
      { stayId, guestId: draft.guest.id, identity: adult },
      deps,
    )

    expect(
      !result.ok &&
        result.error.kind === 'invalid' &&
        result.error.issues.map((i) => i.field),
    ).toEqual([
      'documentType',
      'documentNumber',
      'documentCountry',
      'documentIssuedOn',
    ])
  })

  test('a document with no date of issue printed on it is confirmed, and no date is stored', async () => {
    const stayId = await insertStay()
    const { documentIssuedOn: _none, ...undated } = DE_ADULT
    const identity = { ...undated, issueDateNotPrinted: 'yes' }
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, isLead: true, entryMethod: 'typed', identity },
        deps,
      ),
    )

    valueOf(
      await confirmCheckInGuest(
        { stayId, guestId: draft.guest.id, identity },
        deps,
      ),
    )

    const stored = (await listGuests(db, cipher, stayId))[0]?.identity
    expect(stored).toMatchObject({ issueDateNotPrinted: 'yes' })
    expect(stored?.documentIssuedOn).toBeUndefined()
  })

  test('Kosovo (XK) is accepted in group other, without a date of issue', async () => {
    const stayId = await insertStay()
    await addLead(stayId)
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: XK_ADULT },
        deps,
      ),
    )

    const confirmed = valueOf(
      await confirmCheckInGuest(
        { stayId, guestId: draft.guest.id, identity: XK_ADULT },
        deps,
      ),
    )

    expect(confirmed.guest).toMatchObject({
      status: 'confirmed',
      citizenshipGroup: 'other',
    })
    expect((await listGuests(db, cipher, stayId))[1]?.identity).toMatchObject({
      citizenship: 'XK',
      documentCountry: 'XK',
    })
  })
})

test('no personal value reaches stdout or stderr during a whole check-in', async () => {
  const stayId = await insertStay()
  const logs = await captureLogs(async () => {
    await startCheckIn({ stayId }, deps)
    await addLead(stayId)
    const other = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: DE_ADULT },
        deps,
      ),
    )
    await confirmCheckInGuest(
      {
        stayId,
        guestId: other.guest.id,
        identity: { ...DE_ADULT, firstName: 'Иван' },
      },
      deps,
    )
    await acceptCheckInHouseRules({ stayId, version: 3 }, deps)
    await submitCheckIn({ stayId }, deps)
  })

  expect(logs).toContain('check_in_completed')
  expect(personalValuesIn(logs)).toEqual([])
})
