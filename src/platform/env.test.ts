import { describe, expect, test } from 'vitest'
import { parseEnv } from './env'

const VALID = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  BEDS24_WEBHOOK_SECRET: 'f'.repeat(64),
  BETTER_AUTH_SECRET: 'a'.repeat(64),
  BETTER_AUTH_URL: 'https://admin.example.com',
  DATA_KEY_V1: '0123456789abcdef'.repeat(4),
}

describe('parseEnv', () => {
  test('returns the typed, frozen settings', () => {
    const env = parseEnv(VALID)
    expect(env).toEqual(VALID)
    expect(Object.isFrozen(env)).toBe(true)
  })

  test('names every missing or invalid variable without echoing values', () => {
    expect(() => parseEnv({})).toThrow(
      /DATABASE_URL.*BEDS24_WEBHOOK_SECRET.*BETTER_AUTH_SECRET.*BETTER_AUTH_URL.*DATA_KEY_V1/s,
    )
    const short = { ...VALID, BEDS24_WEBHOOK_SECRET: 'short-secret' }
    expect(() => parseEnv(short)).toThrow(/BEDS24_WEBHOOK_SECRET/)
    expect(() => parseEnv(short)).not.toThrow(/short-secret/)
  })

  test('refuses a short auth secret', () => {
    const short = { ...VALID, BETTER_AUTH_SECRET: 'x'.repeat(31) }
    expect(() => parseEnv(short)).toThrow(/BETTER_AUTH_SECRET: invalid/)
  })

  test('takes the data key as 32 bytes in hex, refusing anything else without echoing it', () => {
    for (const bad of [
      'ab'.repeat(31),
      'ab'.repeat(33),
      'zz'.repeat(32),
      Buffer.alloc(32, 7).toString('base64'),
      ` ${'ab'.repeat(32)}`,
    ]) {
      expect(() => parseEnv({ ...VALID, DATA_KEY_V1: bad })).toThrow(
        /DATA_KEY_V1: invalid/,
      )
      expect(() => parseEnv({ ...VALID, DATA_KEY_V1: bad })).not.toThrow(bad)
    }
    const upper = 'AB'.repeat(32)
    expect(parseEnv({ ...VALID, DATA_KEY_V1: upper }).DATA_KEY_V1).toBe(upper)
  })

  test('takes the auth URL as a bare origin', () => {
    for (const bad of [
      'not a url',
      'ftp://admin.example.com',
      'https://admin.example.com/admin',
      'https://admin.example.com/',
    ]) {
      expect(() => parseEnv({ ...VALID, BETTER_AUTH_URL: bad })).toThrow(
        /BETTER_AUTH_URL: invalid/,
      )
    }
    expect(
      parseEnv({ ...VALID, BETTER_AUTH_URL: 'http://localhost:3000' })
        .BETTER_AUTH_URL,
    ).toBe('http://localhost:3000')
  })

  test('refuses a database address on the internet without TLS', () => {
    for (const url of [
      'postgres://u:p@shuttle.proxy.rlwy.net:12345/railway',
      'postgres://u:p@db.example.com:5432/db?sslmode=disable',
      'postgres://u:p@db.example.com:5432/db?sslmode=prefer',
    ]) {
      expect(() => parseEnv({ ...VALID, DATABASE_URL: url })).toThrow(
        /DATABASE_URL: invalid/,
      )
    }
  })

  test('accepts local and Railway-private addresses, or TLS elsewhere', () => {
    for (const url of [
      'postgres://u:p@localhost:5432/db',
      'postgres://u:p@127.0.0.1:5432/db',
      'postgres://u:p@postgres.railway.internal:5432/railway',
      'postgres://u:p@shuttle.proxy.rlwy.net:12345/railway?sslmode=no-verify',
      'postgres://u:p@db.example.com:5432/db?sslmode=verify-full',
    ]) {
      expect(parseEnv({ ...VALID, DATABASE_URL: url }).DATABASE_URL).toBe(url)
    }
  })
})

describe('parseEnv: optional integration variables', () => {
  const INTEGRATIONS = {
    BEDS24_REFRESH_TOKEN: 'r'.repeat(40),
    SWITCHBOT_TOKEN: 't'.repeat(96),
    SWITCHBOT_SECRET: 's'.repeat(32),
    TELEGRAM_BOT_TOKEN: `123456789:${'A'.repeat(35)}`,
    TELEGRAM_CHAT_ID: '-1001234567890',
    RESEND_API_KEY: `re_${'k'.repeat(30)}`,
    ALERT_EMAIL_FROM: 'alerts@stay.example.com',
    ALERT_EMAIL_TO: 'owner@example.com',
    HEALTHCHECK_PING_URL: 'https://hc-ping.example/abc',
    ACCESS_CODE_PREFIX: 'aptm-p-',
    GUEST_ORIGIN: 'https://stay.example.com',
  }

  test('are all optional', () => {
    expect(parseEnv(VALID)).toEqual(VALID)
  })

  test('are accepted when well-formed', () => {
    expect(parseEnv({ ...VALID, ...INTEGRATIONS })).toEqual({
      ...VALID,
      ...INTEGRATIONS,
    })
  })

  test('an empty value counts as unset, also for a required variable', () => {
    expect(
      parseEnv({ ...VALID, SWITCHBOT_TOKEN: '', SWITCHBOT_SECRET: '' }),
    ).toEqual(VALID)
    expect(() => parseEnv({ ...VALID, DATA_KEY_V1: '' })).toThrow(
      /DATA_KEY_V1: missing/,
    )
  })

  test.each([
    ['TELEGRAM_BOT_TOKEN', 'not-a-bot-token'],
    ['TELEGRAM_CHAT_ID', '@channel'],
    ['ALERT_EMAIL_TO', 'not-an-email'],
    ['HEALTHCHECK_PING_URL', 'http://hc-ping.example/abc'],
    ['ACCESS_CODE_PREFIX', 'APTM-P-'],
    ['ACCESS_CODE_PREFIX', 'aptm-p'],
    ['GUEST_ORIGIN', 'https://stay.example.com/'],
    ['BEDS24_REFRESH_TOKEN', 'short'],
  ])('refuses a malformed %s without echoing it', (name, value) => {
    const pairs: Record<string, string> = {
      TELEGRAM_BOT_TOKEN: INTEGRATIONS.TELEGRAM_BOT_TOKEN,
      TELEGRAM_CHAT_ID: INTEGRATIONS.TELEGRAM_CHAT_ID,
      RESEND_API_KEY: INTEGRATIONS.RESEND_API_KEY,
      ALERT_EMAIL_FROM: INTEGRATIONS.ALERT_EMAIL_FROM,
      ALERT_EMAIL_TO: INTEGRATIONS.ALERT_EMAIL_TO,
    }
    const source = { ...VALID, ...pairs, [name]: value }
    expect(() => parseEnv(source)).toThrow(new RegExp(`${name}: invalid`))
    expect(() => parseEnv(source)).not.toThrow(value)
  })

  test.each([
    ['SWITCHBOT_TOKEN', 'SWITCHBOT_SECRET'],
    ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
    ['RESEND_API_KEY', 'ALERT_EMAIL_TO'],
    ['ALERT_EMAIL_FROM', 'RESEND_API_KEY'],
  ] as const)('%s and %s must be set together', (first, second) => {
    expect(() => parseEnv({ ...VALID, [first]: INTEGRATIONS[first] })).toThrow(
      new RegExp(`${second}: invalid`),
    )
    expect(() =>
      parseEnv({ ...VALID, [second]: INTEGRATIONS[second] }),
    ).toThrow(new RegExp(`${first}: invalid`))
  })

  test("the SwitchBot credentials need this environment's door-code prefix", () => {
    const switchBot = {
      SWITCHBOT_TOKEN: INTEGRATIONS.SWITCHBOT_TOKEN,
      SWITCHBOT_SECRET: INTEGRATIONS.SWITCHBOT_SECRET,
    }
    expect(() => parseEnv({ ...VALID, ...switchBot })).toThrow(
      /ACCESS_CODE_PREFIX: invalid/,
    )
    expect(
      parseEnv({ ...VALID, ...switchBot, ACCESS_CODE_PREFIX: 'aptm-d-' }),
    ).toMatchObject(switchBot)
    expect(parseEnv({ ...VALID, ACCESS_CODE_PREFIX: 'aptm-d-' })).toMatchObject(
      { ACCESS_CODE_PREFIX: 'aptm-d-' },
    )
  })
})

describe('parseEnv: OWNER_SECOND_FACTOR', () => {
  test.each(['on', 'off'])('accepts %s', (value) => {
    expect(parseEnv({ ...VALID, OWNER_SECOND_FACTOR: value })).toMatchObject({
      OWNER_SECOND_FACTOR: value,
    })
  })

  test('is unset by default, which keeps the second factor on', () => {
    expect(parseEnv(VALID).OWNER_SECOND_FACTOR).toBeUndefined()
  })

  test.each(['false', 'OFF', '0', 'no'])(
    'refuses %s, so a typo cannot switch it off',
    (value) => {
      expect(() => parseEnv({ ...VALID, OWNER_SECOND_FACTOR: value })).toThrow(
        /OWNER_SECOND_FACTOR: invalid/,
      )
    },
  )
})

describe('parseEnv: BETTER_AUTH_SECRETS', () => {
  test('is refused, because Better Auth would use it instead of BETTER_AUTH_SECRET', () => {
    expect(() =>
      parseEnv({ ...VALID, BETTER_AUTH_SECRETS: `1:${'b'.repeat(64)}` }),
    ).toThrow(/BETTER_AUTH_SECRETS: invalid/)
  })

  test('an empty value counts as unset', () => {
    expect(parseEnv({ ...VALID, BETTER_AUTH_SECRETS: '' })).toEqual(VALID)
  })
})
