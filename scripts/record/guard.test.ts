import { describe, expect, test } from 'vitest'
import {
  LIVE_ACCOUNT_FLAG,
  environmentLabel,
  liveAccountRefusal,
  refusalReason,
} from './guard'

describe('refusalReason', () => {
  test('lets a staging run through', () => {
    expect(
      refusalReason({
        RAILWAY_ENVIRONMENT_NAME: 'staging',
        ACCESS_CODE_PREFIX: 'aptm-s-',
      }),
    ).toBeNull()
  })

  test.each(['production', 'Production', ' production '])(
    'refuses the environment name %j',
    (name) => {
      expect(refusalReason({ RAILWAY_ENVIRONMENT_NAME: name })).toContain(
        'production',
      )
    },
  )

  test('refuses the production code prefix, whatever the environment name says', () => {
    expect(
      refusalReason({
        RAILWAY_ENVIRONMENT_NAME: 'staging',
        ACCESS_CODE_PREFIX: 'aptm-p-',
      }),
    ).toContain('production prefix')
  })

  test('refuses a run that does not say where its credentials are from', () => {
    expect(refusalReason({})).toContain('not set')
    expect(refusalReason({ RAILWAY_ENVIRONMENT_NAME: '  ' })).toContain(
      'not set',
    )
  })
})

describe('liveAccountRefusal', () => {
  test('refuses a live-account recording that has not been acknowledged, saying it is the live account', () => {
    const reason = liveAccountRefusal('beds24', [])
    expect(reason).toContain('live')
    expect(reason).toContain(LIVE_ACCOUNT_FLAG)
    expect(reason).not.toContain('staging credentials')
  })

  test('lets it through with the flag, whatever the environment name says', () => {
    expect(liveAccountRefusal('beds24', [LIVE_ACCOUNT_FLAG])).toBeNull()
    expect(
      liveAccountRefusal('beds24', ['--dry-run', LIVE_ACCOUNT_FLAG]),
    ).toBeNull()
  })
})

describe('environmentLabel', () => {
  test('labels a live-account recording as such, never as staging', () => {
    expect(
      environmentLabel('live', { RAILWAY_ENVIRONMENT_NAME: 'staging' }),
    ).toBe('live-account')
  })

  test('labels a staging recording with the environment name', () => {
    expect(
      environmentLabel('staging', { RAILWAY_ENVIRONMENT_NAME: 'staging' }),
    ).toBe('staging')
    expect(environmentLabel('staging', {})).toBe('unknown')
  })
})
