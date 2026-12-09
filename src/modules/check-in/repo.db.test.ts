// The check-in repo against a real Postgres: guests saved with their identity encrypted (AAD = guest row id),
// read back decrypted, the check-in's status columns, and the purge that empties identities but keeps the counts.
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import type { Identity } from './model/identity'
import { PRIVACY_NOTICE_VERSION } from './model/privacy-notice'
import {
  IdentityDecryptionError,
  acceptHouseRules,
  addGuest,
  clearHouseRulesRecord,
  confirmPrivacy,
  getCheckIn,
  getOrCreateCheckIn,
  listGuests,
  markCheckInCompleted,
  markCheckInReleased,
  purgeStayGuestIdentities,
  reopenPurgedCheckIn,
  syncMinorFlags,
  updateGuest,
} from './repo'
import type { CheckInRecord } from './repo'
import { guest } from './schema'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: '0123456789abcdef'.repeat(4) }),
)
const otherCipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: 'fedcba9876543210'.repeat(4) }),
)
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const AT = new Date('2027-01-10T13:05:00.000Z')

// Made-up people only.
const BG_LEAD: Identity = {
  firstName: 'Иван',
  middleName: 'Петров',
  lastName: 'Иванов',
  birthDate: '1985-03-07',
  sex: 'M',
  citizenship: 'BG',
  egn: '8503070001',
  documentType: 'ICA',
  documentNumber: 'AA1234567',
  documentCountry: 'BG',
  documentIssuedOn: '2020-05-01',
}
const DE_GUEST: Identity = {
  firstName: 'Zoë',
  lastName: "O'Brien-Schmidt",
  birthDate: '2012-11-30',
  sex: 'F',
  citizenship: 'DE',
  documentType: 'PAS',
  documentNumber: 'C01X00T47',
  documentCountry: 'DE',
}
const PERSONAL_VALUES = [
  'Иван',
  'Петров',
  'Иванов',
  '1985-03-07',
  '8503070001',
  'AA1234567',
  '2020-05-01',
  'Zoë',
  "O'Brien",
  'C01X00T47',
]

afterEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await db.$client.end()
})

let bookingCounter = 5000

async function makeStay(): Promise<string> {
  const id = randomUUID()
  bookingCounter += 1
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, arrival_on, departure_on, beds24_status, beds24_modified_at, last_synced_at)
    values (${id}, ${bookingCounter}, 761494, ${A10_ID}, 'confirmed', '2027-01-10', '2027-01-13', 'confirmed', now(), now())`)
  return id
}

async function newCheckIn(): Promise<CheckInRecord> {
  return getOrCreateCheckIn(db, await makeStay())
}

async function storedIdentity(guestId: string): Promise<string | null> {
  const row = (
    await db
      .select({ value: guest.identityEnc })
      .from(guest)
      .where(eq(guest.id, guestId))
  ).at(0)
  return row?.value ?? null
}

describe('getOrCreateCheckIn', () => {
  test('creates one not_started check-in per stay and returns the same one again', async () => {
    const stayId = await makeStay()
    const first = await getOrCreateCheckIn(db, stayId, { locale: 'bg' })
    const second = await getOrCreateCheckIn(db, stayId)
    expect(second).toEqual(first)
    expect(first).toMatchObject({
      stayId,
      status: 'not_started',
      locale: 'bg',
      houseRulesVersion: null,
      completedAt: null,
      guestsScanned: 0,
    })
  })

  test('getCheckIn is null for a stay without one', async () => {
    expect(await getCheckIn(db, await makeStay())).toBeNull()
  })
})

describe('addGuest and listGuests', () => {
  test('round-trips the identity through encryption, in position order', async () => {
    const checkIn = await newCheckIn()
    const lead = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'scanned',
      identity: BG_LEAD,
    })
    const child = await addGuest(db, cipher, checkIn, {
      isLead: false,
      entryMethod: 'typed',
      identity: DE_GUEST,
      arrivalOn: '2027-01-11',
    })
    expect(lead).toMatchObject({ position: 1, status: 'draft', isLead: true })
    expect(child).toMatchObject({ position: 2, arrivalOn: '2027-01-11' })

    const guests = await listGuests(db, cipher, checkIn.stayId)
    expect(guests.map((g) => g.id)).toEqual([lead.id, child.id])
    expect(guests[0]?.identity).toEqual(BG_LEAD)
    expect(guests[1]?.identity).toEqual(DE_GUEST)
    expect(guests[1]).toMatchObject({
      stayId: checkIn.stayId,
      checkInId: checkIn.id,
      entryMethod: 'typed',
      departureOn: null,
      citizenshipGroup: null,
      isMinor: false,
      purgedAt: null,
    })
  })

  test('stores ciphertext only: no personal value appears in the column', async () => {
    const checkIn = await newCheckIn()
    const lead = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    const other = await addGuest(db, cipher, checkIn, {
      isLead: false,
      entryMethod: 'typed',
      identity: DE_GUEST,
    })
    const stored = [
      await storedIdentity(lead.id),
      await storedIdentity(other.id),
    ]
    for (const value of stored) {
      expect(value).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
      for (const personal of PERSONAL_VALUES)
        expect(value).not.toContain(personal)
    }
  })

  test('only the values the schema outputs are stored (unknown keys dropped)', async () => {
    const checkIn = await newCheckIn()
    const withExtra = { ...DE_GUEST, expiresOn: '2030-01-01' }
    const saved = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: withExtra,
    })
    const read = (await listGuests(db, cipher, checkIn.stayId)).at(0)
    expect(read?.identity).toEqual(DE_GUEST)
    expect(saved.identity).toEqual(DE_GUEST)
  })

  test('refuses an identity that fails the schema, without echoing the value', async () => {
    const checkIn = await newCheckIn()
    const bad = { ...BG_LEAD, documentNumber: '=HYPERLINK(1)' }
    const attempt = addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: bad,
    })
    await expect(attempt).rejects.toThrow(/guest\.identity_enc/)
    await expect(attempt).rejects.not.toThrow(/HYPERLINK/)
    expect(await listGuests(db, cipher, checkIn.stayId)).toEqual([])
  })

  test('lists only the guests of the asked stay', async () => {
    const one = await newCheckIn()
    const two = await newCheckIn()
    await addGuest(db, cipher, one, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    expect(await listGuests(db, cipher, two.stayId)).toEqual([])
  })
})

describe('decryption failures', () => {
  test('a value copied to another guest row fails, naming the row and column only', async () => {
    const checkIn = await newCheckIn()
    const lead = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    const other = await addGuest(db, cipher, checkIn, {
      isLead: false,
      entryMethod: 'typed',
      identity: DE_GUEST,
    })
    const copied = await storedIdentity(lead.id)
    await db
      .update(guest)
      .set({ identityEnc: copied })
      .where(eq(guest.id, other.id))

    const error: unknown = await listGuests(db, cipher, checkIn.stayId).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(IdentityDecryptionError)
    const failure = error as IdentityDecryptionError
    expect(failure).toMatchObject({
      table: 'guest',
      column: 'identity_enc',
      rowId: other.id,
      reason: 'authentication-failed',
    })
    expect(failure.rowId).toBe(other.id)
    expect(failure.message).not.toContain(other.id)
    expect(failure.message).not.toContain(copied ?? 'unreachable')
    for (const personal of PERSONAL_VALUES)
      expect(failure.message).not.toContain(personal)
  })

  test('a different key cannot read the value', async () => {
    const checkIn = await newCheckIn()
    await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    await expect(
      listGuests(db, otherCipher, checkIn.stayId),
    ).rejects.toBeInstanceOf(IdentityDecryptionError)
  })

  test('a malformed stored value is reported as malformed', async () => {
    const checkIn = await newCheckIn()
    const lead = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    await db
      .update(guest)
      .set({ identityEnc: 'Иван Иванов' })
      .where(eq(guest.id, lead.id))
    const error: unknown = await listGuests(db, cipher, checkIn.stayId).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({ reason: 'malformed', rowId: lead.id })
    expect(String(error)).not.toContain('Иван')
  })
})

describe('updateGuest', () => {
  test('confirms a draft and re-encrypts the edited identity', async () => {
    const checkIn = await newCheckIn()
    const draft = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: { firstName: 'Иван' },
    })
    const before = await storedIdentity(draft.id)
    const updated = await updateGuest(
      db,
      cipher,
      { stayId: checkIn.stayId, guestId: draft.id },
      {
        identity: BG_LEAD,
        status: 'confirmed',
        isMinor: false,
        citizenshipGroup: 'bg',
      },
    )
    expect(updated).toMatchObject({
      id: draft.id,
      status: 'confirmed',
      citizenshipGroup: 'bg',
      identity: BG_LEAD,
    })
    expect(await storedIdentity(draft.id)).not.toBe(before)
    const read = (await listGuests(db, cipher, checkIn.stayId)).at(0)
    expect(read?.identity).toEqual(BG_LEAD)
  })

  test('changes only the given columns', async () => {
    const checkIn = await newCheckIn()
    const saved = await addGuest(db, cipher, checkIn, {
      isLead: false,
      entryMethod: 'typed',
      identity: DE_GUEST,
      citizenshipGroup: 'eea_ch',
      isMinor: true,
    })
    const updated = await updateGuest(
      db,
      cipher,
      { stayId: checkIn.stayId, guestId: saved.id },
      { departureOn: '2027-01-12' },
    )
    expect(updated).toMatchObject({
      identity: DE_GUEST,
      isMinor: true,
      citizenshipGroup: 'eea_ch',
      departureOn: '2027-01-12',
      status: 'draft',
    })
  })

  test('is null for a guest of another stay (a link only reaches its own stay)', async () => {
    const one = await newCheckIn()
    const two = await newCheckIn()
    const saved = await addGuest(db, cipher, one, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    const result = await updateGuest(
      db,
      cipher,
      { stayId: two.stayId, guestId: saved.id },
      { identity: DE_GUEST },
    )
    expect(result).toBeNull()
    const read = (await listGuests(db, cipher, one.stayId)).at(0)
    expect(read?.identity).toEqual(BG_LEAD)
  })

  test('is null for a purged guest, so a purge cannot be undone by an edit', async () => {
    const checkIn = await newCheckIn()
    const saved = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    await purgeStayGuestIdentities(db, checkIn.stayId, AT)
    const result = await updateGuest(
      db,
      cipher,
      { stayId: checkIn.stayId, guestId: saved.id },
      { identity: BG_LEAD },
    )
    expect(result).toBeNull()
    expect(await storedIdentity(saved.id)).toBeNull()
  })
})

describe('check-in status columns', () => {
  test('records the accepted house rules version and time, and the privacy confirmation', async () => {
    const checkIn = await newCheckIn()
    await acceptHouseRules(db, checkIn.id, { version: 3, at: AT })
    const updated = await confirmPrivacy(db, checkIn.id, AT)
    expect(updated).toMatchObject({
      houseRulesVersion: 3,
      houseRulesAcceptedAt: AT,
      privacyConfirmedAt: AT,
      privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      status: 'not_started',
    })
  })

  test('a plain update moves updated_at on (the repo does not stamp it by hand)', async () => {
    const checkIn = await newCheckIn()
    const old = new Date('2020-01-01T00:00:00Z')
    await db.execute(
      sql`update check_in set updated_at = ${old.toISOString()} where id = ${checkIn.id}`,
    )
    await confirmPrivacy(db, checkIn.id, AT)
    const row = (
      await db.execute(
        sql`select updated_at from check_in where id = ${checkIn.id}`,
      )
    ).rows.at(0)
    expect(new Date(String(row?.updated_at)).getTime()).toBeGreaterThan(
      old.getTime(),
    )
  })

  test('completes once; a second call changes nothing', async () => {
    const checkIn = await newCheckIn()
    expect(
      await markCheckInCompleted(db, checkIn.id, {
        completedBy: 'guest',
        at: AT,
      }),
    ).toBe(true)
    const later = new Date(AT.getTime() + 60_000)
    expect(
      await markCheckInCompleted(db, checkIn.id, {
        completedBy: 'owner',
        at: later,
      }),
    ).toBe(false)
    expect(await getCheckIn(db, checkIn.stayId)).toMatchObject({
      status: 'completed',
      completedBy: 'guest',
      completedAt: AT,
    })
  })

  test('releases only a not_started check-in, and a release can still complete', async () => {
    const checkIn = await newCheckIn()
    expect(
      await markCheckInReleased(db, checkIn.id, { at: AT, note: 'Airbnb' }),
    ).toBe(true)
    expect(await markCheckInReleased(db, checkIn.id, { at: AT })).toBe(false)
    expect(await getCheckIn(db, checkIn.stayId)).toMatchObject({
      status: 'released',
      releasedAt: AT,
      releasedNote: 'Airbnb',
    })
    await markCheckInCompleted(db, checkIn.id, { completedBy: 'owner', at: AT })
    expect(await markCheckInReleased(db, checkIn.id, { at: AT })).toBe(false)
    expect((await getCheckIn(db, checkIn.stayId))?.status).toBe('completed')
  })

  test('clearHouseRulesRecord empties the version and time of the stay only', async () => {
    const one = await newCheckIn()
    const two = await newCheckIn()
    await acceptHouseRules(db, one.id, { version: 2, at: AT })
    await acceptHouseRules(db, two.id, { version: 2, at: AT })
    expect(await clearHouseRulesRecord(db, one.stayId)).toBe(1)
    expect(await getCheckIn(db, one.stayId)).toMatchObject({
      houseRulesVersion: null,
      houseRulesAcceptedAt: null,
    })
    expect((await getCheckIn(db, two.stayId))?.houseRulesVersion).toBe(2)
  })
})

describe('purge and erasure', () => {
  test('purgeStayGuestIdentities empties identity_enc and keeps the non-personal columns', async () => {
    const checkIn = await newCheckIn()
    const saved = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'scanned',
      identity: BG_LEAD,
      citizenshipGroup: 'bg',
    })
    await updateGuest(
      db,
      cipher,
      { stayId: checkIn.stayId, guestId: saved.id },
      { status: 'confirmed' },
    )
    expect(await purgeStayGuestIdentities(db, checkIn.stayId, AT)).toBe(1)
    expect(await purgeStayGuestIdentities(db, checkIn.stayId, AT)).toBe(0)
    expect(await storedIdentity(saved.id)).toBeNull()
    const read = (await listGuests(db, cipher, checkIn.stayId)).at(0)
    expect(read).toMatchObject({
      identity: null,
      purgedAt: AT,
      status: 'confirmed',
      isLead: true,
      citizenshipGroup: 'bg',
      entryMethod: 'scanned',
    })
  })

  test('purgeStayGuestIdentities empties every guest of the stay, drafts too, and counts them', async () => {
    const one = await newCheckIn()
    const two = await newCheckIn()
    for (const identity of [BG_LEAD, DE_GUEST])
      await addGuest(db, cipher, one, {
        isLead: identity === BG_LEAD,
        entryMethod: 'typed',
        identity,
      })
    await addGuest(db, cipher, two, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    expect(await purgeStayGuestIdentities(db, one.stayId, AT)).toBe(2)
    expect(await purgeStayGuestIdentities(db, one.stayId, AT)).toBe(0)
    const purged = await listGuests(db, cipher, one.stayId)
    expect(purged.map((g) => g.identity)).toEqual([null, null])
    const kept = await listGuests(db, cipher, two.stayId)
    expect(kept[0]?.identity).toEqual(BG_LEAD)
  })
})

describe('syncMinorFlags (the stored minor flag follows the arrival day)', () => {
  // Turns 18 on 2027-01-15: a minor for the booked arrival on the 10th, an adult if the booking moves to the 20th.
  const TURNING_18: Identity = { ...DE_GUEST, birthDate: '2009-01-15' }

  test("re-derives is_minor from the birth date on each guest's arrival day and returns the rows changed", async () => {
    const checkIn = await newCheckIn()
    const teen = await addGuest(db, cipher, checkIn, {
      isLead: false,
      entryMethod: 'typed',
      identity: TURNING_18,
      isMinor: true,
    })
    const lead = await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: BG_LEAD,
    })
    const moved = { id: checkIn.stayId, arrivalOn: '2027-01-20' }
    expect(await syncMinorFlags(db, cipher, moved)).toBe(1)
    const guests = await listGuests(db, cipher, checkIn.stayId)
    expect(guests.map((g) => [g.id, g.isMinor])).toEqual([
      [teen.id, false],
      [lead.id, false],
    ])
    expect(await syncMinorFlags(db, cipher, moved)).toBe(0)
  })

  test("uses the guest's own arrival when they have one", async () => {
    const checkIn = await newCheckIn()
    await addGuest(db, cipher, checkIn, {
      isLead: false,
      entryMethod: 'typed',
      identity: TURNING_18,
      isMinor: true,
      arrivalOn: '2027-01-16',
    })
    expect(
      await syncMinorFlags(db, cipher, {
        id: checkIn.stayId,
        arrivalOn: '2027-01-10',
      }),
    ).toBe(1)
  })

  test('leaves purged guests and guests without a birth date alone', async () => {
    const checkIn = await newCheckIn()
    await addGuest(db, cipher, checkIn, {
      isLead: false,
      entryMethod: 'typed',
      identity: TURNING_18,
      isMinor: true,
    })
    await purgeStayGuestIdentities(db, checkIn.stayId, AT)
    await addGuest(db, cipher, checkIn, {
      isLead: true,
      entryMethod: 'typed',
      identity: { citizenship: 'DE' },
      isMinor: true,
    })
    expect(
      await syncMinorFlags(db, cipher, {
        id: checkIn.stayId,
        arrivalOn: '2027-01-20',
      }),
    ).toBe(0)
  })
})

describe('reopenPurgedCheckIn', () => {
  test('a reinstated stay is asked for the privacy confirmation again, whatever the check-in status', async () => {
    const completed = await newCheckIn()
    const notStarted = await newCheckIn()
    for (const record of [completed, notStarted]) {
      await confirmPrivacy(db, record.id, AT)
    }
    await markCheckInCompleted(db, completed.id, {
      completedBy: 'guest',
      at: AT,
    })

    await reopenPurgedCheckIn(db, completed.stayId, [])
    await reopenPurgedCheckIn(db, notStarted.stayId, [])

    expect(await getCheckIn(db, completed.stayId)).toMatchObject({
      status: 'not_started',
      privacyConfirmedAt: null,
      privacyNoticeVersion: null,
    })
    expect(await getCheckIn(db, notStarted.stayId)).toMatchObject({
      status: 'not_started',
      privacyConfirmedAt: null,
      privacyNoticeVersion: null,
    })
  })

  test('another stay keeps its privacy confirmation', async () => {
    const one = await newCheckIn()
    const two = await newCheckIn()
    await confirmPrivacy(db, one.id, AT)
    await confirmPrivacy(db, two.id, AT)

    await reopenPurgedCheckIn(db, one.stayId, [])

    expect((await getCheckIn(db, two.stayId))?.privacyConfirmedAt).toEqual(AT)
  })
})
