import { afterEach, describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ENV_KEYS, parseEnv, scriptDatabaseUrl } from './env'

const VALID = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  BEDS24_WEBHOOK_SECRET: 'f'.repeat(64),
  BETTER_AUTH_SECRET: 'a'.repeat(64),
  BETTER_AUTH_URL: 'https://admin.example.com',
  DATA_KEY_V1: '0123456789abcdef'.repeat(4),
}

describe('parseEnv', () => {
  test('a previous admin address must also be a bare HTTPS site outside local development', () => {
    const previous = 'https://previous.example.test'
    expect(
      parseEnv({ ...VALID, PREVIOUS_ADMIN_ORIGIN: previous })
        .PREVIOUS_ADMIN_ORIGIN,
    ).toBe(previous)
    for (const bad of [
      'http://previous.example.test',
      previous + '/',
      previous + '/admin',
      previous + '?query',
      'https://user@previous.example.test',
    ]) {
      expect(() => parseEnv({ ...VALID, PREVIOUS_ADMIN_ORIGIN: bad })).toThrow(
        /PREVIOUS_ADMIN_ORIGIN: invalid/,
      )
    }
  })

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

  test('takes extra data keys, the current key id and a pinned row-hash key', () => {
    const extra = {
      DATA_KEY_V2: 'cd'.repeat(32),
      DATA_KEY_CURRENT: 'v2',
      ROW_HASH_KEY: 'ef'.repeat(32),
    }
    expect(parseEnv({ ...VALID, ...extra })).toEqual({ ...VALID, ...extra })
  })

  test('refuses a bad extra key, current key id or row-hash key, without echoing them', () => {
    for (const bad of [
      { DATA_KEY_V2: 'ab'.repeat(31) },
      { DATA_KEY_CURRENT: 'latest' },
      { ROW_HASH_KEY: 'zz'.repeat(32) },
    ]) {
      const name = Object.keys(bad)[0] ?? ''
      expect(() => parseEnv({ ...VALID, ...bad })).toThrow(
        new RegExp(`${name}: invalid`),
      )
      const value = Object.values(bad)[0] ?? ''
      expect(() => parseEnv({ ...VALID, ...bad })).not.toThrow(value)
    }
  })

  test('refuses a current key that has no DATA_KEY_V<n> set, so a typo stops the start', () => {
    expect(() => parseEnv({ ...VALID, DATA_KEY_CURRENT: 'v2' })).toThrow(
      /DATA_KEY_CURRENT: invalid/,
    )
    expect(
      parseEnv({ ...VALID, DATA_KEY_CURRENT: 'v1' }).DATA_KEY_CURRENT,
    ).toBe('v1')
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

  test('takes the auth URL over https only, except on this machine', () => {
    for (const bad of [
      'http://admin.example.com',
      'http://previous.example.test',
    ]) {
      expect(() => parseEnv({ ...VALID, BETTER_AUTH_URL: bad })).toThrow(
        /BETTER_AUTH_URL: invalid/,
      )
    }
    for (const good of [
      'https://previous.example.test',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://[::1]:3000',
    ]) {
      expect(
        parseEnv({ ...VALID, BETTER_AUTH_URL: good }).BETTER_AUTH_URL,
      ).toBe(good)
    }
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

  test('refuses any query key but one sslmode, since node-postgres reads the last sslmode and takes the host from ?host=', () => {
    for (const url of [
      'postgres://u:p@shuttle.proxy.rlwy.net:12345/railway?sslmode=no-verify&sslmode=disable',
      'postgres://u:p@localhost:5432/db?host=shuttle.proxy.rlwy.net',
      'postgres://u:p@postgres.railway.internal:5432/railway?host=shuttle.proxy.rlwy.net',
      'postgres://u:p@shuttle.proxy.rlwy.net:12345/railway?sslmode=no-verify&ssl=0',
    ]) {
      expect(() => parseEnv({ ...VALID, DATABASE_URL: url })).toThrow(
        /DATABASE_URL: invalid/,
      )
      expect(() => scriptDatabaseUrl(url)).toThrow(/sslmode=no-verify/)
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

describe('scriptDatabaseUrl', () => {
  test('refuses what the app refuses, naming the rule and never the value', () => {
    for (const url of [
      undefined,
      'mysql://u:made-up-password@localhost/db',
      'postgres://u:made-up-password@shuttle.proxy.rlwy.net:12345/railway',
      'postgres://u:made-up-password@db.example.com:5432/db?sslmode=prefer',
    ]) {
      expect(() => scriptDatabaseUrl(url)).toThrow(/sslmode=no-verify/)
      expect(() => scriptDatabaseUrl(url)).not.toThrow(/made-up-password/)
    }
  })

  test('accepts a local, Railway-private or encrypted URL as it is', () => {
    for (const url of [
      'postgres://u:p@localhost:5432/db',
      'postgres://u:p@postgres.railway.internal:5432/railway',
      'postgres://u:p@shuttle.proxy.rlwy.net:12345/railway?sslmode=no-verify',
    ]) {
      expect(scriptDatabaseUrl(url)).toBe(url)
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

describe('parseEnv: environment safety on Railway', () => {
  const PRODUCTION = { RAILWAY_ENVIRONMENT_NAME: 'production' }
  const STAGING = { RAILWAY_ENVIRONMENT_NAME: 'staging' }
  const SWITCHBOT = {
    SWITCHBOT_TOKEN: 't'.repeat(96),
    SWITCHBOT_SECRET: 's'.repeat(32),
  }

  test('OWNER_SECOND_FACTOR=off is refused in the production environment', () => {
    expect(() =>
      parseEnv({ ...VALID, ...PRODUCTION, OWNER_SECOND_FACTOR: 'off' }),
    ).toThrow(/OWNER_SECOND_FACTOR: invalid/)
  })

  test('OWNER_SECOND_FACTOR=off is accepted on staging and where there is no Railway name (local, e2e)', () => {
    expect(
      parseEnv({ ...VALID, ...STAGING, OWNER_SECOND_FACTOR: 'off' }),
    ).toMatchObject({ OWNER_SECOND_FACTOR: 'off' })
    expect(
      parseEnv({
        ...VALID,
        OWNER_SECOND_FACTOR: 'off',
        NODE_ENV: 'production',
      }),
    ).toMatchObject({ OWNER_SECOND_FACTOR: 'off' })
  })

  test('OWNER_SECOND_FACTOR=off is refused wherever SwitchBot keys are set, saying why', () => {
    const staging = {
      ...VALID,
      ...STAGING,
      ...SWITCHBOT,
      ACCESS_CODE_PREFIX: 'aptm-s-',
      OWNER_SECOND_FACTOR: 'off',
    }
    expect(() => parseEnv(staging)).toThrow(
      /OWNER_SECOND_FACTOR: invalid \(must not be off while SWITCHBOT_TOKEN is set: it reaches real door codes\)/,
    )
    const { RAILWAY_ENVIRONMENT_NAME: _name, ...local } = staging
    expect(() => parseEnv(local)).toThrow(/OWNER_SECOND_FACTOR: invalid/)
  })

  test('OWNER_SECOND_FACTOR=off is refused wherever a Beds24 token is set, saying why', () => {
    expect(() =>
      parseEnv({
        ...VALID,
        ...STAGING,
        BEDS24_REFRESH_TOKEN: 'r'.repeat(40),
        GUEST_ORIGIN: 'https://guest.example.com',
        OWNER_SECOND_FACTOR: 'off',
      }),
    ).toThrow(
      /OWNER_SECOND_FACTOR: invalid \(must not be off while BEDS24_REFRESH_TOKEN is set: it reaches real bookings\)/,
    )
  })

  test('the keys alone are fine with the second factor on or unset', () => {
    const keyed = {
      ...VALID,
      ...STAGING,
      ...SWITCHBOT,
      ACCESS_CODE_PREFIX: 'aptm-s-',
      BEDS24_REFRESH_TOKEN: 'r'.repeat(40),
      GUEST_ORIGIN: 'https://guest.example.com',
    }
    expect(parseEnv(keyed)).toMatchObject(STAGING)
    expect(parseEnv({ ...keyed, OWNER_SECOND_FACTOR: 'on' })).toMatchObject({
      OWNER_SECOND_FACTOR: 'on',
    })
  })

  test('OWNER_SECOND_FACTOR=on and unset are accepted in production', () => {
    expect(parseEnv({ ...VALID, ...PRODUCTION })).toMatchObject(PRODUCTION)
    expect(
      parseEnv({ ...VALID, ...PRODUCTION, OWNER_SECOND_FACTOR: 'on' }),
    ).toMatchObject({ OWNER_SECOND_FACTOR: 'on' })
  })

  test('OWNER_SECOND_FACTOR=off is refused with the production door-code prefix, even without a Railway name', () => {
    expect(() =>
      parseEnv({
        ...VALID,
        ACCESS_CODE_PREFIX: 'aptm-p-',
        OWNER_SECOND_FACTOR: 'off',
      }),
    ).toThrow(/OWNER_SECOND_FACTOR: invalid/)
  })

  test('the production prefix belongs to the production environment and to nothing else', () => {
    expect(() =>
      parseEnv({
        ...VALID,
        ...PRODUCTION,
        ...SWITCHBOT,
        ACCESS_CODE_PREFIX: 'aptm-s-',
      }),
    ).toThrow(/ACCESS_CODE_PREFIX: invalid/)
    expect(() =>
      parseEnv({ ...VALID, ...STAGING, ACCESS_CODE_PREFIX: 'aptm-p-' }),
    ).toThrow(/ACCESS_CODE_PREFIX: invalid/)
    expect(() =>
      parseEnv({
        ...VALID,
        RAILWAY_ENVIRONMENT_NAME: 'prod',
        ACCESS_CODE_PREFIX: 'aptm-p-',
      }),
    ).toThrow(/ACCESS_CODE_PREFIX: invalid/)
  })

  test('the matching prefixes are accepted', () => {
    expect(
      parseEnv({ ...VALID, ...PRODUCTION, ACCESS_CODE_PREFIX: 'aptm-p-' }),
    ).toMatchObject({ ACCESS_CODE_PREFIX: 'aptm-p-' })
    expect(
      parseEnv({ ...VALID, ...STAGING, ACCESS_CODE_PREFIX: 'aptm-s-' }),
    ).toMatchObject({ ACCESS_CODE_PREFIX: 'aptm-s-' })
  })

  test('either prefix is accepted when there is no Railway name (local and e2e)', () => {
    for (const prefix of ['aptm-p-', 'aptm-d-']) {
      expect(parseEnv({ ...VALID, ACCESS_CODE_PREFIX: prefix })).toMatchObject({
        ACCESS_CODE_PREFIX: prefix,
      })
    }
  })

  test('a Railway environment without a prefix and without SwitchBot is accepted', () => {
    expect(parseEnv({ ...VALID, ...PRODUCTION })).toMatchObject(PRODUCTION)
    expect(parseEnv({ ...VALID, ...STAGING })).toMatchObject(STAGING)
  })

  test('SwitchBot in production still needs a prefix', () => {
    expect(() => parseEnv({ ...VALID, ...PRODUCTION, ...SWITCHBOT })).toThrow(
      /ACCESS_CODE_PREFIX: invalid/,
    )
  })
})

describe('parseEnv: BEDS24_REFRESH_TOKEN needs GUEST_ORIGIN', () => {
  const TOKEN = { BEDS24_REFRESH_TOKEN: 'r'.repeat(40) }

  test('is refused without GUEST_ORIGIN, so imported bookings never miss their link', () => {
    expect(() => parseEnv({ ...VALID, ...TOKEN })).toThrow(
      /GUEST_ORIGIN: invalid/,
    )
  })

  test('is accepted with GUEST_ORIGIN, and GUEST_ORIGIN alone is accepted', () => {
    const origin = { GUEST_ORIGIN: 'https://stay.example.com' }
    expect(parseEnv({ ...VALID, ...TOKEN, ...origin })).toMatchObject(TOKEN)
    expect(parseEnv({ ...VALID, ...origin })).toMatchObject(origin)
  })
})

describe('getEnv: warning while the second factor is off', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  async function bootWith(extra: Record<string, string>): Promise<string> {
    for (const [name, value] of Object.entries({ ...VALID, ...extra })) {
      vi.stubEnv(name, value)
    }
    vi.resetModules()
    const written: string[] = []
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      written.push(String(chunk))
      return true
    })
    const fresh = await import('./env')
    fresh.getEnv()
    fresh.getEnv()
    return written.join('')
  }

  test('logs one warning when OWNER_SECOND_FACTOR is off', async () => {
    const output = await bootWith({ OWNER_SECOND_FACTOR: 'off' })
    expect(output.match(/owner_second_factor_off/g)).toHaveLength(1)
    expect(output).toContain('"level":"warn"')
  })

  test('logs nothing when the second factor is on', async () => {
    expect(await bootWith({})).not.toContain('owner_second_factor_off')
  })
})

describe('parseEnv: deliberate pauses', () => {
  test('takes on or off for door codes and guest messages, nothing else', () => {
    const env = parseEnv({ ...VALID, DOOR_CODES: 'off', GUEST_MESSAGES: 'on' })
    expect([env.DOOR_CODES, env.GUEST_MESSAGES]).toEqual(['off', 'on'])
    for (const variable of ['DOOR_CODES', 'GUEST_MESSAGES']) {
      expect(() => parseEnv({ ...VALID, [variable]: 'paused' })).toThrow(
        new RegExp(`${variable}: invalid`),
      )
    }
  })
})

describe('.env.example', () => {
  const example = readFileSync(
    fileURLToPath(new URL('../../.env.example', import.meta.url)),
    'utf8',
  )
  /** Set by Railway or refused outright: named in a comment, never given a line of their own. */
  const NEVER_SET_BY_HAND = new Set([
    'RAILWAY_ENVIRONMENT_NAME',
    'BETTER_AUTH_SECRETS',
  ])

  /** The spare rotation keys after V2: named once as a range in the key-rotation comment, not one line each. */
  const SPARE_ROTATION_KEY = /^DATA_KEY_V[3-9]$/
  const ROTATION_RANGE = 'DATA_KEY_V2 .. DATA_KEY_V9'

  test('has a line for every variable the app reads, so a fresh copy names them all', () => {
    const missing = ENV_KEYS.filter((key) => {
      if (SPARE_ROTATION_KEY.test(key)) return !example.includes(ROTATION_RANGE)
      return NEVER_SET_BY_HAND.has(key)
        ? !example.includes(key)
        : !new RegExp(`^${key}=`, 'm').test(example)
    })
    expect(missing).toEqual([])
  })
})
