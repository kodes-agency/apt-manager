import { describe, expect, test } from 'vitest'
import { refusalReason } from './guard'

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
