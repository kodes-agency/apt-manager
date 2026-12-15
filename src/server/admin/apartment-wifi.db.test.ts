// Synthetic networks only. Exercise the same owner save and guest home reads as the HTTP handlers.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  A10_ID,
  A11_ID,
  CHECK_IN,
  CHECK_OUT,
  auditRows,
  captureLogs,
  cipher,
  completeCheckIn,
  db,
  insertStay,
  releaseCheckIn,
  resetTables,
} from '#/flows/access-flows.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import { loadGuestHomeAnswer } from '../guest/home-work'
import {
  loadApartmentWifi,
  previewApartmentWifi,
  saveApartmentWifi,
} from './apartments-work'

const network = { network: '  Test & Guest  ', password: 'a;b:c,"Δ test! ' }
const second = { network: 'Fictional 2', password: 'sample-guest-2' }
const services = (now = CHECK_IN) => testServices(now, { db, cipher }).services
const save = (id: string, value: unknown) =>
  saveApartmentWifi(services(), id, value)
async function guest(stayId: string, held = false, now = CHECK_IN) {
  const page = await loadGuestHomeAnswer(services(now), { stayId, held })
  if (page.kind !== 'ok') throw new Error('test stay missing')
  const wifi = page.result.kind === 'home' ? page.result.home.wifi : undefined
  if (!wifi) return undefined
  expect(wifi.until).toBeGreaterThan(now.getTime())
  expect(wifi.serverNow).toBe(now.getTime())
  return { network: wifi.network, password: wifi.password }
}

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('apartment guest Wi-Fi', () => {
  test('saves an encrypted pair, hides existing passwords in the editor and audits only the change', async () => {
    const logs = await captureLogs(async () => {
      expect(await save(A10_ID, network)).toEqual({ ok: true, changed: true })
      expect(await save(A10_ID, network)).toEqual({ ok: true, changed: false })
    })
    const rows = await loadApartmentWifi(services())
    expect(rows).toEqual([
      { id: A10_ID, code: 'A10', network: network.network, unreadable: false },
      { id: A11_ID, code: 'A11', network: null, unreadable: false },
    ])
    const raw = await db.execute(
      sql`select wifi_enc from apartment where id=${A10_ID}`,
    )
    expect(raw.rows[0]?.wifi_enc).toBeTruthy()
    for (const text of [
      logs,
      JSON.stringify(raw.rows),
      JSON.stringify(await auditRows()),
    ]) {
      expect(text).not.toContain(network.network)
      expect(text).not.toContain('a;b:c')
    }
    expect(await auditRows()).toEqual([
      {
        action: 'apartment_changed',
        details: { apartmentId: A10_ID, fields: ['wifi'] },
      },
    ])
  })
  test('the owner can request just one saved QR, including after a password change', async () => {
    const preview = (id: string) => previewApartmentWifi(services(), id)
    await save(A10_ID, network)
    expect(await preview(A11_ID)).toBeNull()
    expect(await preview('unknown')).toBeNull()
    const before = await preview(A10_ID)
    if (!before) throw new Error('missing saved Wi-Fi preview')
    expect(Object.keys(before).sort()).toEqual(['image', 'network'])
    expect(before.network).toBe(network.network)
    expect(before.image).toMatch(/^data:image\/svg\+xml;base64,/)
    const svg = Buffer.from(before.image.split(',')[1], 'base64').toString(
      'utf8',
    )
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(svg).toContain('<path')
    expect(svg).not.toContain('Test &')
    expect(svg).not.toContain('a;b:c')
    expect(svg).not.toContain('WIFI:')
    await save(A11_ID, second)
    expect((await preview(A11_ID))?.network).toBe(second.network)
    expect(await preview(A10_ID)).toEqual(before)
    await save(A10_ID, { ...network, password: 'Replacement passphrase' })
    const after = await preview(A10_ID)
    expect(after?.network).toBe(network.network)
    expect(after?.image).not.toBe(before.image)
    await save(A10_ID, null)
    expect(await preview(A10_ID)).toBeNull()
    expect(await auditRows()).toHaveLength(4)
  })
  test('an invalid or incomplete edit cannot erase the current pair', async () => {
    await save(A10_ID, network)
    for (const value of [
      { network: '  ', password: 'abc' },
      { ...network, password: '' },
      { ...network, password: 'a\nb' },
      { ...network, network: 'a'.repeat(33) },
      { ...network, network: 'Ж'.repeat(17) },
      { ...network, password: 'x'.repeat(129) },
      { ...network, password: 'a\ud800b' },
      { ...network, code: 'A11' },
      {},
      undefined,
    ])
      expect(await save(A10_ID, value)).toEqual({ ok: false, kind: 'invalid' })
    for (const id of ['bad-id', '019b0000-0000-7000-8000-00000000dead']) {
      expect(await save(id, network)).toEqual({ ok: false, kind: 'not_found' })
    }
    expect((await loadApartmentWifi(services()))[0]?.network).toBe(
      network.network,
    )
    expect(await auditRows()).toHaveLength(1)
  })
  test('shows only the current apartment after check-in or owner release and preserves spaces', async () => {
    await save(A10_ID, network)
    await save(A11_ID, second)
    const { id } = await insertStay({ apartmentId: A10_ID })
    expect(await guest(id)).toBeUndefined()
    await completeCheckIn(id, CHECK_IN)
    expect(await guest(id)).toEqual(network)
    expect(await guest(id, true)).toBeUndefined()
    await db.execute(sql`update stay set apartment_id=${A11_ID} where id=${id}`)
    expect(await guest(id)).toEqual(second)
    await db.execute(sql`update stay set apartment_id=null where id=${id}`)
    expect(await guest(id)).toBeUndefined()
    const released = await insertStay({ apartmentId: A10_ID })
    await releaseCheckIn(released.id, CHECK_IN)
    expect(await guest(released.id)).toEqual(network)
    expect(await save(A10_ID, null)).toEqual({ ok: true, changed: true })
    expect(await save(A10_ID, null)).toEqual({ ok: true, changed: false })
    expect(await guest(released.id)).toBeUndefined()
    expect((await loadApartmentWifi(services()))[1]?.network).toBe(
      second.network,
    )
  })
  test('no credentials for a cancelled, departed, purged, expired or no-show stay', async () => {
    await save(A10_ID, network)
    const { id } = await insertStay({
      apartmentId: A10_ID,
      checkOutAt: CHECK_OUT,
    })
    await completeCheckIn(id, CHECK_IN)
    expect(await guest(id)).toEqual(network)
    expect(await guest(id, false, CHECK_OUT)).toBeUndefined()
    await db.execute(
      sql`update stay set left_early_on='2027-01-10' where id=${id}`,
    )
    expect(await guest(id)).toBeUndefined()
    await db.execute(
      sql`update stay set left_early_on=null, no_show_at=now(),no_show_by='owner' where id=${id}`,
    )
    expect(await guest(id)).toBeUndefined()
    await db.execute(
      sql`update stay set no_show_at=null, no_show_by=null,purged_at=now() where id=${id}`,
    )
    expect(await guest(id)).toBeUndefined()
    await db.execute(
      sql`update stay set purged_at=null,status='cancelled',cancelled_at=now() where id=${id}`,
    )
    expect(await guest(id)).toBeUndefined()
  })
  test('a swapped ciphertext cannot disclose another apartment’s Wi-Fi or break the home page', async () => {
    await save(A10_ID, network)
    await db.execute(
      sql`update apartment set wifi_enc=(select wifi_enc from apartment where id=${A10_ID}) where id=${A11_ID}`,
    )
    const { id } = await insertStay({ apartmentId: A11_ID })
    await completeCheckIn(id, CHECK_IN)
    const logs = await captureLogs(async () => {
      expect(await guest(id)).toBeUndefined()
      expect(await previewApartmentWifi(services(), A11_ID)).toBeNull()
      expect((await loadApartmentWifi(services()))[1]).toMatchObject({
        network: null,
        unreadable: true,
      })
    })
    expect(logs).toContain('apartment_wifi_unreadable')
    expect(logs).not.toContain(network.password)
    expect(await save(A11_ID, second)).toEqual({ ok: true, changed: true })
    expect(await guest(id)).toEqual(second)
  })
})
