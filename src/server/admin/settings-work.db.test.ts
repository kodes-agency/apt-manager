// The settings and access point work against a real Postgres: valid saves with one audit row per changed key (key
// name only), refusal of the whole form on one bad value, house rules versions, the lockbox code never in the page
// data, and which services are set up.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '#/flows/access-flows.test-support'
import {
  resetJobTables,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import {
  loadAccessPointsView,
  revealCode,
  saveAccessPoint,
} from './access-points-work'
import {
  loadSettingsView,
  saveHouseRulesFromAdmin,
  saveSettings,
} from './settings-work'

const NOW = new Date('2027-01-10T12:00:00Z')
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const LOCKBOX_CODE = '73519'

const services = () => testServices(NOW).services

async function audit(): Promise<readonly Record<string, unknown>[]> {
  const result = await db.execute(
    sql`select action, subject_type, subject_id, details from audit_log order by at, id`,
  )
  return result.rows
}

beforeEach(async () => {
  await resetJobTables()
  await db.execute(sql`truncate access_point cascade`)
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

describe('saveSettings', () => {
  test('stores changed keys and audits each key name, not the value', async () => {
    const saved = await saveSettings(services(), {
      'stay.check_in_time': '15:30',
      'stay.check_out_time': '11:00',
      'links.grace_days': '1', // the default: unchanged, so no row and no audit
    })

    expect(saved).toEqual({
      ok: true,
      changed: 2,
      values: {
        'stay.check_in_time': '15:30',
        'stay.check_out_time': '11:00',
        'links.grace_days': '1',
      },
    })
    const view = await loadSettingsView(services())
    const field = view.groups
      .flatMap((g) => g.fields)
      .find((f) => f.key === 'stay.check_in_time')
    expect(field?.value).toBe('15:30')
    const rows = await audit()
    expect(rows.map((r) => r.subject_id)).toEqual([
      'stay.check_in_time',
      'stay.check_out_time',
    ])
    expect(JSON.stringify(rows)).not.toContain('15:30')
  })

  test('one bad value refuses the whole form and stores nothing', async () => {
    const saved = await saveSettings(services(), {
      'stay.check_in_time': '15:30',
      'access.pin_length': '3',
    })

    expect(saved.ok).toBe(false)
    expect(saved.ok ? [] : Object.keys(saved.errors)).toEqual([
      'access.pin_length',
    ])
    expect(JSON.stringify(saved)).not.toContain('"3"')
    const stored = await db.execute(sql`select count(*)::int as n from setting`)
    expect(stored.rows[0]?.n).toBe(0)
    expect(await audit()).toEqual([])
  })

  test('room ids, a checkbox and the cleared phone', async () => {
    await saveSettings(services(), {
      'contact.emergency_phone': '+359 88 123 4567',
    })

    const saved = await saveSettings(services(), {
      'beds24.virtual_room_ids': '761531, 761532',
      'esti.corrections_in_csv': true,
      'contact.emergency_phone': '',
    })

    expect(saved).toMatchObject({ ok: true, changed: 3 })
    const fields = (await loadSettingsView(services())).groups.flatMap(
      (g) => g.fields,
    )
    const valueOf = (key: string) => fields.find((f) => f.key === key)?.value
    expect(valueOf('beds24.virtual_room_ids')).toBe('761531, 761532')
    expect(valueOf('esti.corrections_in_csv')).toBe(true)
    expect(valueOf('contact.emergency_phone')).toBe('')
  })

  test("the owner's pauses are their own group of checkboxes, off by default, and each change is audited by key name", async () => {
    const before = await loadSettingsView(services())
    const pauses = before.groups.find((g) => g.id === 'pauses')
    expect(pauses?.fields.map((f) => [f.key, f.input, f.value])).toEqual([
      ['automation.door_codes_paused', 'checkbox', false],
      ['automation.guest_messages_paused', 'checkbox', false],
    ])

    const paused = await saveSettings(services(), {
      'automation.door_codes_paused': true,
      'automation.guest_messages_paused': false,
    })
    const resumed = await saveSettings(services(), {
      'automation.door_codes_paused': false,
      'automation.guest_messages_paused': false,
    })

    expect(paused).toMatchObject({ ok: true, changed: 1 })
    expect(resumed).toMatchObject({ ok: true, changed: 1 })
    expect(
      (await audit()).map((r) => [r.action, r.subject_id, r.details]),
    ).toEqual([
      [
        'settings_changed',
        'automation.door_codes_paused',
        { key: 'automation.door_codes_paused' },
      ],
      [
        'settings_changed',
        'automation.door_codes_paused',
        { key: 'automation.door_codes_paused' },
      ],
    ])
  })

  test('refuses a key that is not editable here, house rules included', async () => {
    const saved = await saveSettings(services(), {
      'checkin.house_rules': '{}',
      'no.such.key': 'x',
    })

    expect(saved.ok).toBe(false)
    expect(await audit()).toEqual([])
  })

  describe('a form that was loaded before another save', () => {
    const KEYS = ['stay.check_in_time', 'stay.check_out_time'] as const

    beforeEach(async () => {
      await saveSettings(services(), {
        'stay.check_in_time': '14:00',
        'stay.check_out_time': '10:00',
      })
      await db.execute(sql`truncate audit_log`)
    })

    async function loadedValues(): Promise<Record<string, string | boolean>> {
      const fields = (await loadSettingsView(services())).groups.flatMap(
        (g) => g.fields,
      )
      return Object.fromEntries(
        KEYS.map((key) => [
          key,
          fields.find((f) => f.key === key)?.value ?? '',
        ]),
      )
    }

    test('is refused whole and writes nothing it sent', async () => {
      const loadedByBoth = await loadedValues()
      const first = await saveSettings(
        services(),
        { ...loadedByBoth, 'stay.check_in_time': '15:30' },
        loadedByBoth,
      )

      const stale = await saveSettings(
        services(),
        { ...loadedByBoth, 'stay.check_out_time': '11:00' },
        loadedByBoth,
      )

      expect(first).toMatchObject({ ok: true, changed: 1 })
      expect(stale).toMatchObject({ ok: false, kind: 'changed_elsewhere' })
      const after = await loadedValues()
      expect(after).toEqual({ ...loadedByBoth, 'stay.check_in_time': '15:30' })
      expect((await audit()).map((r) => r.subject_id)).toEqual([
        'stay.check_in_time',
      ])
    })

    test('saves once it was loaded again', async () => {
      const loadedByBoth = await loadedValues()
      await saveSettings(
        services(),
        { ...loadedByBoth, 'stay.check_in_time': '15:30' },
        loadedByBoth,
      )

      const reloaded = await loadedValues()
      const saved = await saveSettings(
        services(),
        { ...reloaded, 'stay.check_out_time': '11:00' },
        reloaded,
      )

      expect(saved).toMatchObject({ ok: true, changed: 1 })
    })

    test('answers what it stored, which the same page sends as loaded with its next save', async () => {
      const loaded = await loadedValues()
      const first = await saveSettings(
        services(),
        { ...loaded, 'stay.check_in_time': '15:30' },
        loaded,
      )
      if (!first.ok) throw new Error('the first save was refused')
      const stored = await loadedValues()

      const second = await saveSettings(
        services(),
        {
          ...loaded,
          'stay.check_in_time': '15:30',
          'stay.check_out_time': '11:00',
        },
        first.values,
      )

      expect(first.values).toEqual(stored)
      expect(second).toMatchObject({ ok: true, changed: 1 })
    })

    test('without what it loaded (a page from before the check) saves as before', async () => {
      const saved = await saveSettings(services(), {
        'stay.check_in_time': '15:30',
      })

      expect(saved).toMatchObject({ ok: true, changed: 1 })
    })
  })
})

describe('house rules', () => {
  const noParties = {
    sign: 'party',
    kind: 'forbidden',
    title: { en: 'No parties', bg: 'Без партита' },
    detail: { en: 'Quiet from 22:00.', bg: 'Тишина от 22:00.' },
  } as const

  test('the version goes up on a change and stays on an unchanged save', async () => {
    const first = await saveHouseRulesFromAdmin(services(), {
      en: 'No parties.',
      bg: 'Без партита.',
      highlights: [],
    })
    const same = await saveHouseRulesFromAdmin(services(), {
      en: 'No parties.',
      bg: 'Без партита.',
      highlights: [],
    })
    const second = await saveHouseRulesFromAdmin(services(), {
      en: 'No parties or pets.',
      bg: 'Без партита и животни.',
      highlights: [],
    })
    const blank = await saveHouseRulesFromAdmin(services(), {
      en: ' ',
      bg: 'x',
      highlights: [],
    })

    expect(first).toMatchObject({ ok: true, version: 1, changed: true })
    expect(same).toMatchObject({ ok: true, version: 1, changed: false })
    expect(second).toMatchObject({ ok: true, version: 2, changed: true })
    expect(blank.ok).toBe(false)
    expect((await loadSettingsView(services())).houseRules).toMatchObject({
      version: 2,
      en: 'No parties or pets.',
      highlights: [],
    })
  })

  test('a change to the highlighted rules is a new version; the same rules again are not', async () => {
    const text = { en: 'No parties.', bg: 'Без партита.' }
    await saveHouseRulesFromAdmin(services(), { ...text, highlights: [] })

    const added = await saveHouseRulesFromAdmin(services(), {
      ...text,
      highlights: [noParties],
    })
    const same = await saveHouseRulesFromAdmin(services(), {
      ...text,
      highlights: [noParties],
    })
    const removed = await saveHouseRulesFromAdmin(services(), {
      ...text,
      highlights: [],
    })

    expect(added).toMatchObject({ ok: true, version: 2, changed: true })
    expect(same).toMatchObject({ ok: true, version: 2, changed: false })
    expect(removed).toMatchObject({ ok: true, version: 3, changed: true })
  })

  test('stores titles and details without the spaces around them', async () => {
    await saveHouseRulesFromAdmin(services(), {
      en: 'No parties.',
      bg: 'Без партита.',
      highlights: [
        {
          ...noParties,
          title: { en: '  No parties ', bg: ' Без партита' },
          detail: { en: ' Quiet from 22:00. ', bg: '' },
        },
      ],
    })

    expect((await loadSettingsView(services())).houseRules.highlights).toEqual([
      {
        ...noParties,
        detail: { en: 'Quiet from 22:00.', bg: '' },
      },
    ])
  })

  test('a save answers the rules as stored, so the form confirms with them and not with what was typed', async () => {
    const typed = {
      en: 'No parties. ',
      bg: 'Без партита.',
      highlights: [
        { ...noParties, title: { en: ' No parties ', bg: 'Без партита ' } },
      ],
    }

    const changed = await saveHouseRulesFromAdmin(services(), typed)
    const unchanged = await saveHouseRulesFromAdmin(services(), typed)

    const stored = {
      en: 'No parties. ',
      bg: 'Без партита.',
      highlights: [noParties],
    }
    expect(changed).toEqual({ ok: true, version: 1, changed: true, ...stored })
    expect(unchanged).toEqual({
      ok: true,
      version: 1,
      changed: false,
      ...stored,
    })
    expect((await loadSettingsView(services())).houseRules).toMatchObject(
      stored,
    )
  })

  test('refuses a highlighted rule with no title in one language, and saves nothing', async () => {
    const outcome = await saveHouseRulesFromAdmin(services(), {
      en: 'No parties.',
      bg: 'Без партита.',
      highlights: [{ ...noParties, title: { en: 'No parties', bg: '  ' } }],
    })

    expect(outcome).toEqual({
      ok: false,
      message: 'Give every highlighted rule a title in both languages.',
    })
    expect((await loadSettingsView(services())).houseRules.version).toBeNull()
  })

  describe('a save from a page loaded before another save', () => {
    const text = { en: 'No parties.', bg: 'Без партита.' }

    test('is refused, keeps the newer rules and does not raise the version', async () => {
      await saveHouseRulesFromAdmin(services(), { ...text, highlights: [] })
      const loaded = (await loadSettingsView(services())).houseRules
      await saveHouseRulesFromAdmin(services(), {
        en: 'No parties or pets.',
        bg: 'Без партита и животни.',
        highlights: [],
        expectedVersion: loaded.version,
      })

      const stale = await saveHouseRulesFromAdmin(services(), {
        en: 'Quiet after 22:00.',
        bg: 'Тишина след 22:00.',
        highlights: [],
        expectedVersion: loaded.version,
      })

      expect(stale).toMatchObject({ ok: false, kind: 'changed_elsewhere' })
      expect((await loadSettingsView(services())).houseRules).toMatchObject({
        version: 2,
        en: 'No parties or pets.',
      })
      expect(
        (await audit()).filter((r) => r.subject_id === 'checkin.house_rules'),
      ).toHaveLength(2)
    })

    test('a page loaded before the first save is refused once rules exist', async () => {
      await saveHouseRulesFromAdmin(services(), { ...text, highlights: [] })

      const stale = await saveHouseRulesFromAdmin(services(), {
        en: 'Other.',
        bg: 'Друго.',
        highlights: [],
        expectedVersion: null,
      })

      expect(stale).toMatchObject({ ok: false, kind: 'changed_elsewhere' })
    })

    test('the current version saves, and a page from before the check saves too', async () => {
      const first = await saveHouseRulesFromAdmin(services(), {
        ...text,
        highlights: [],
        expectedVersion: null,
      })
      const second = await saveHouseRulesFromAdmin(services(), {
        en: 'No parties or pets.',
        bg: 'Без партита и животни.',
        highlights: [],
        expectedVersion: 1,
      })
      const third = await saveHouseRulesFromAdmin(services(), {
        en: 'Quiet hours.',
        bg: 'Тихи часове.',
        highlights: [],
      })

      expect(first).toMatchObject({ ok: true, version: 1, changed: true })
      expect(second).toMatchObject({ ok: true, version: 2, changed: true })
      expect(third).toMatchObject({ ok: true, version: 3, changed: true })
    })
  })
})

describe('connections', () => {
  test('say which outside services are set up, by name only', async () => {
    const view = await loadSettingsView(
      testServices(NOW, { notifiers: {}, access: null }).services,
    )

    const by = Object.fromEntries(
      view.connections.map((c) => [c.name, c.isConfigured]),
    )
    expect(by).toMatchObject({
      Beds24: true,
      SwitchBot: false,
      Telegram: false,
      Email: false,
    })
  })
})

describe('access points', () => {
  const lockbox = {
    apartmentId: null,
    name: 'Lockbox',
    kind: 'lockbox',
    method: 'static_code',
    providerDeviceId: null,
    staticCode: LOCKBOX_CODE,
    instructions: null,
    role: 'fallback',
    showFrom: 'arrival_day',
    active: true,
    sortOrder: 5,
  }

  test('create, list without the code, reveal and edit', async () => {
    const made = await saveAccessPoint(services(), null, lockbox)
    if (!made.ok) throw new Error('not created')

    const view = await loadAccessPointsView(services())
    expect(JSON.stringify(view)).not.toContain(LOCKBOX_CODE)
    expect(view.points[0]).toMatchObject({
      name: 'Lockbox',
      hasStaticCode: true,
    })
    expect(view.apartments.map((a) => a.code)).toEqual(['A10', 'A11'])
    expect(await revealCode(services(), made.id)).toEqual({
      code: LOCKBOX_CODE,
    })

    const edited = await saveAccessPoint(services(), made.id, {
      ...lockbox,
      staticCode: undefined,
      name: 'Gate lockbox',
    })
    expect(edited).toEqual({ ok: true, id: made.id, changed: true })
    expect(await revealCode(services(), made.id)).toEqual({
      code: LOCKBOX_CODE,
    })
  })

  test('invalid values come back as field messages, with no secret in them', async () => {
    const bad = await saveAccessPoint(services(), null, {
      ...lockbox,
      method: 'provider_code',
      apartmentId: A10_ID,
      providerDeviceId: 'xyz',
      staticCode: LOCKBOX_CODE,
    })

    expect(bad).toMatchObject({ ok: false, kind: 'invalid' })
    expect(JSON.stringify(bad)).not.toContain(LOCKBOX_CODE)
    expect(bad.ok ? {} : bad.issues).toHaveProperty('providerDeviceId')
  })
})
