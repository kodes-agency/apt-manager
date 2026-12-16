import { describe, expect, test } from 'vitest'
import { parseEnv } from '#/platform/env'
import {
  PRODUCTION_CODE_PREFIX,
  containerConfig,
  integrationSwitches,
  missingRequiredIntegrations,
} from './container-config'

const BASE = {
  DATABASE_URL: 'postgres://localhost:5432/app',
  BEDS24_WEBHOOK_SECRET: 'w'.repeat(32),
  BETTER_AUTH_SECRET: 's'.repeat(32),
  BETTER_AUTH_URL: 'https://admin.example.test',
  DATA_KEY_V1: 'a'.repeat(64),
}

const ALL = {
  ...BASE,
  BEDS24_REFRESH_TOKEN: 'r'.repeat(40),
  SWITCHBOT_TOKEN: 't'.repeat(40),
  SWITCHBOT_SECRET: 'b'.repeat(32),
  ACCESS_CODE_PREFIX: 'aptm-d-',
  TELEGRAM_BOT_TOKEN: `123456:${'x'.repeat(35)}`,
  TELEGRAM_CHAT_ID: '-1001234',
  RESEND_API_KEY: `re_${'k'.repeat(20)}`,
  ALERT_EMAIL_FROM: 'alerts@example.test',
  ALERT_EMAIL_TO: 'owner@example.test',
  HEALTHCHECK_PING_URL: 'https://hc.example.test/ping/abc',
  GUEST_ORIGIN: 'https://stay.example.test',
}

describe('containerConfig', () => {
  test('a former admin site stays separate from the current admin and guest sites', () => {
    const previous = 'https://previous.example.test'
    expect(
      containerConfig(parseEnv({ ...ALL, PREVIOUS_ADMIN_ORIGIN: previous })),
    ).toMatchObject({
      adminOrigin: BASE.BETTER_AUTH_URL,
      guestOrigin: ALL.GUEST_ORIGIN,
      previousAdminOrigin: previous,
    })
  })

  test('with only required variables, credential-based integrations are off', () => {
    const config = containerConfig(parseEnv(BASE))
    expect(config).toEqual({
      adminOrigin: 'https://admin.example.test',
      guestOrigin: null,
      webhookSecret: BASE.BEDS24_WEBHOOK_SECRET,
      beds24: null,
      switchbot: null,
      telegram: null,
      email: null,
      healthcheck: null,
      isProduction: false,
      environmentName: 'local',
      doorCodesEnabled: true,
      guestMessagesEnabled: true,
      guestLinkChatEnabled: false,
      ownerPushEnabled: true,
    })
  })

  test.each([
    'http://localhost:3000',
    'https://localhost:3000',
    'http://127.0.0.1:3000',
    'https://[::1]:3000',
  ])('local sign-in at %s keeps Web Push disabled', (origin) => {
    const config = containerConfig(
      parseEnv({ ...BASE, BETTER_AUTH_URL: origin }),
    )
    expect(config.adminOrigin).toBe(origin)
    expect(config.ownerPushEnabled).toBe(false)
  })

  test('owner push requires two-step sign-in', () => {
    const enabled = (value: string) =>
      containerConfig(parseEnv({ ...BASE, OWNER_SECOND_FACTOR: value }))
        .ownerPushEnabled
    expect(enabled('off')).toBe(false)
    expect(enabled('on')).toBe(true)
  })

  test('with every variable set, every integration is on', () => {
    const config = containerConfig(parseEnv(ALL))
    expect(config.guestOrigin).toBe('https://stay.example.test')
    expect(config.beds24).toEqual({
      refreshToken: ALL.BEDS24_REFRESH_TOKEN,
      writesEnabled: false,
    })
    expect(config.switchbot).toEqual({
      token: ALL.SWITCHBOT_TOKEN,
      secret: ALL.SWITCHBOT_SECRET,
      prefix: 'aptm-d-',
      cleanupEnabled: false,
    })
    expect(config.telegram).toEqual({
      botToken: ALL.TELEGRAM_BOT_TOKEN,
      chatId: '-1001234',
    })
    expect(config.email).toEqual({
      provider: 'resend',
      apiKey: ALL.RESEND_API_KEY,
      from: 'alerts@example.test',
      to: 'owner@example.test',
    })
    expect(config.healthcheck).toEqual({ url: ALL.HEALTHCHECK_PING_URL })
  })

  test('daily code cleanup is on only in the production environment with the production code prefix', () => {
    const cleanup = (name: string | undefined, prefix: string) =>
      containerConfig(
        parseEnv({
          ...ALL,
          ACCESS_CODE_PREFIX: prefix,
          ...(name === undefined ? {} : { RAILWAY_ENVIRONMENT_NAME: name }),
        }),
      ).switchbot?.cleanupEnabled
    expect(cleanup('production', PRODUCTION_CODE_PREFIX)).toBe(true)
    // Production keys and prefix on a laptop or a one-off run: never clean up.
    expect(cleanup(undefined, PRODUCTION_CODE_PREFIX)).toBe(false)
    expect(cleanup('staging', 'aptm-s-')).toBe(false)
    expect(cleanup(undefined, 'aptm-d-')).toBe(false)
  })

  test('an empty variable counts as unset: clearing it in Railway switches the integration off', () => {
    const config = containerConfig(
      parseEnv({ ...ALL, BEDS24_REFRESH_TOKEN: '', HEALTHCHECK_PING_URL: '' }),
    )
    expect(config.beds24).toBeNull()
    expect(config.healthcheck).toBeNull()
    expect(config.telegram).not.toBeNull()
  })

  test('the access code prefix alone does not switch SwitchBot on', () => {
    const config = containerConfig(
      parseEnv({ ...BASE, ACCESS_CODE_PREFIX: 'aptm-d-' }),
    )
    expect(config.switchbot).toBeNull()
  })

  test('production is told by the Railway environment name alone', () => {
    const named = (name: string | undefined) =>
      containerConfig(
        parseEnv({
          ...BASE,
          ...(name === undefined ? {} : { RAILWAY_ENVIRONMENT_NAME: name }),
        }),
      ).isProduction
    expect(named('production')).toBe(true)
    expect(named('staging')).toBe(false)
    expect(named('Production')).toBe(false)
    expect(named(undefined)).toBe(false)
  })

  test('Beds24 writes are on in production only: staging, local and the e2e build cannot write', () => {
    const writes = (name: string | undefined) =>
      containerConfig(
        parseEnv({
          ...ALL,
          ACCESS_CODE_PREFIX: name === 'production' ? 'aptm-p-' : 'aptm-s-',
          ...(name === undefined ? {} : { RAILWAY_ENVIRONMENT_NAME: name }),
        }),
      ).beds24?.writesEnabled
    expect(writes('production')).toBe(true)
    expect(writes('staging')).toBe(false)
    expect(writes(undefined)).toBe(false)
  })

  test('the start-up switches name the environment and whether Beds24 writes are on, never a value', () => {
    const switches = (name: string | undefined, prefix: string) =>
      integrationSwitches(
        containerConfig(
          parseEnv({
            ...ALL,
            ACCESS_CODE_PREFIX: prefix,
            ...(name === undefined ? {} : { RAILWAY_ENVIRONMENT_NAME: name }),
          }),
        ),
      )
    expect(switches('production', 'aptm-p-')).toMatchObject({
      environment: 'production',
      beds24Writes: true,
      beds24: true,
    })
    expect(switches(undefined, 'aptm-d-')).toMatchObject({
      environment: 'local',
      beds24Writes: false,
    })
    expect(integrationSwitches(containerConfig(parseEnv(BASE)))).toMatchObject({
      beds24: false,
      beds24Writes: false,
    })
    expect(JSON.stringify(switches('staging', 'aptm-s-'))).not.toContain(
      ALL.BEDS24_REFRESH_TOKEN,
    )
  })

  test('door codes and guest messages run unless paused on purpose with off', () => {
    const paused = containerConfig(
      parseEnv({ ...ALL, DOOR_CODES: 'off', GUEST_MESSAGES: 'off' }),
    )
    expect([paused.doorCodesEnabled, paused.guestMessagesEnabled]).toEqual([
      false,
      false,
    ])
    const on = containerConfig(
      parseEnv({ ...ALL, DOOR_CODES: 'on', GUEST_MESSAGES: 'on' }),
    )
    expect([on.doorCodesEnabled, on.guestMessagesEnabled]).toEqual([true, true])
    expect(integrationSwitches(paused)).toMatchObject({
      doorCodes: false,
      guestMessages: false,
    })
  })
})

describe('missingRequiredIntegrations', () => {
  const production = (over: Record<string, string> = {}) =>
    containerConfig(
      parseEnv({
        ...BASE,
        RAILWAY_ENVIRONMENT_NAME: 'production',
        ...over,
      }),
    )

  test('production lists every integration, the monitor and an alert channel it lacks', () => {
    expect(missingRequiredIntegrations(production())).toEqual([
      'beds24',
      'switchbot',
      'healthcheck',
      'alert_channel',
    ])
  })

  test('one notifier is enough, and a complete production lacks nothing', () => {
    const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, ...withEmailOnly } = ALL
    expect(TELEGRAM_BOT_TOKEN).toBeDefined()
    expect(TELEGRAM_CHAT_ID).toBeDefined()
    expect(
      missingRequiredIntegrations(
        production({ ...withEmailOnly, ACCESS_CODE_PREFIX: 'aptm-p-' }),
      ),
    ).toEqual([])
  })

  test('nothing is required outside production', () => {
    expect(
      missingRequiredIntegrations(containerConfig(parseEnv(BASE))),
    ).toEqual([])
  })
})

describe('AWS alert routing', () => {
  const keys = {
    ALERT_AWS_REGION: 'eu-west-3',
    ALERT_AWS_ACCESS_KEY_ID: 'AKIA' + 'X'.repeat(16),
    ALERT_AWS_SECRET_ACCESS_KEY: 'y'.repeat(40),
  }
  const prod = {
    ...BASE,
    ...keys,
    RAILWAY_ENVIRONMENT_NAME: 'production',
    ALERT_EMAIL_FROM: 'alerts@example.test',
    ALERT_EMAIL_TO: 'owner@example.test',
  }
  test('uses the SES email provider with the optional production heartbeat', () => {
    const config = containerConfig(
      parseEnv({ ...prod, HEALTHCHECK_CLOUDWATCH: 'on' }),
    )
    expect(config.email).toMatchObject({
      provider: 'ses',
      from: prod.ALERT_EMAIL_FROM,
      to: prod.ALERT_EMAIL_TO,
      region: keys.ALERT_AWS_REGION,
    })
    expect(config.healthcheck).toMatchObject({
      aws: { region: keys.ALERT_AWS_REGION },
    })
    expect(missingRequiredIntegrations(config)).toEqual(['beds24', 'switchbot'])
    const status = integrationSwitches(config)
    expect(status).toMatchObject({ email: true, healthcheck: true })
    for (const secret of [...Object.values(keys), prod.ALERT_EMAIL_TO])
      expect(JSON.stringify(status)).not.toContain(secret)
  })
  test('a mail sender alone cannot imply monitor health', () => {
    const config = containerConfig(parseEnv(prod))
    expect(missingRequiredIntegrations(config)).toContain('healthcheck')
  })
  test.each([
    { ALERT_AWS_SECRET_ACCESS_KEY: '' },
    { ALERT_AWS_ACCESS_KEY_ID: '' },
    { ALERT_AWS_REGION: '' },
    { ALERT_AWS_REGION: 'eu-west-3.invalid/path' },
    { ALERT_EMAIL_FROM: '' },
    { ALERT_EMAIL_TO: '' },
    { RESEND_API_KEY: ALL.RESEND_API_KEY },
    {
      HEALTHCHECK_CLOUDWATCH: 'on',
      HEALTHCHECK_PING_URL: ALL.HEALTHCHECK_PING_URL,
    },
    { HEALTHCHECK_CLOUDWATCH: 'on', RAILWAY_ENVIRONMENT_NAME: 'staging' },
  ])('refuses partial, ambiguous or unsafe combinations %#', (override) => {
    const attempt = () => parseEnv({ ...prod, ...override })
    expect(attempt).toThrow()
    expect(attempt).not.toThrow(keys.ALERT_AWS_SECRET_ACCESS_KEY)
  })
  test('a production monitor requires credentials', () => {
    expect(() =>
      parseEnv({
        ...BASE,
        RAILWAY_ENVIRONMENT_NAME: 'production',
        HEALTHCHECK_CLOUDWATCH: 'on',
      }),
    ).toThrow(/ALERT_AWS/)
  })
})

test('link messages require an explicit production opt-in', () => {
  const direct = (environment: string, enabled?: string) =>
    containerConfig(
      parseEnv({
        ...ALL,
        ACCESS_CODE_PREFIX:
          environment === 'production' ? 'aptm-p-' : 'aptm-s-',
        RAILWAY_ENVIRONMENT_NAME: environment,
        GUEST_LINK_CHAT: enabled,
      }),
    ).guestLinkChatEnabled
  expect(direct('production')).toBe(false)
  expect(direct('production', 'off')).toBe(false)
  expect(direct('staging', 'on')).toBe(false)
  expect(direct('production', 'on')).toBe(true)
  expect(() => direct('production', 'invalid')).toThrow()
})

test('only a complete Railway bucket enables photos, malformed references leave check-in running', () => {
  const vars = {
    GUIDE_PHOTO_BUCKET: 'guide-test',
    GUIDE_PHOTO_REGION: 'auto',
    GUIDE_PHOTO_ENDPOINT: 'https://t3.storageapi.dev',
    GUIDE_PHOTO_ACCESS_KEY_ID: 'test-id',
    GUIDE_PHOTO_SECRET_ACCESS_KEY: 'secret-sentinel',
  }
  const config = (change: Record<string, string | undefined>) =>
    containerConfig(parseEnv({ ...BASE, ...vars, ...change }))
  expect(config({}).guidePhotos?.bucket).toBe('guide-test')
  expect(config({ GUIDE_PHOTO_REGION: 'ams' }).guidePhotos?.region).toBe('ams')
  expect(
    integrationSwitches(
      config({ GUIDE_PHOTO_ENDPOINT: 'https://t3.storageapi.dev/' }),
    ).guidePhotos,
  ).toBe(true)
  expect(JSON.stringify(integrationSwitches(config({})))).not.toContain(
    'secret-sentinel',
  )
  for (const name of Object.keys(vars))
    expect(config({ [name]: undefined }).guidePhotos).toBeUndefined()
  for (const bad of [
    { GUIDE_PHOTO_BUCKET: 'untrusted.example' },
    { GUIDE_PHOTO_REGION: 'other' },
    { GUIDE_PHOTO_ENDPOINT: 'https://elsewhere.test' },
  ]) {
    expect(config(bad).guidePhotos).toBeUndefined()
    expect(config(bad).adminOrigin).toBe(BASE.BETTER_AUTH_URL)
  }
})
