// The guidebook's audit actions (wave 8): each is about one guide, by its row id, and an edit names the changed
// fields only, never a title or a block's text.
import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import {
  auditDetailsSchema,
  auditSubjectTypeOf,
  isAuditSubjectId,
} from './actions'

const ROW = newId()

describe('guide audit actions', () => {
  test.each([
    ['guide_created', { guideId: ROW }],
    ['guide_changed', { guideId: ROW, fields: ['title', 'blocks'] }],
    ['guide_published', { guideId: ROW }],
    ['guide_unpublished', { guideId: ROW }],
    ['guide_deleted', { guideId: ROW }],
  ] as const)(
    '%s accepts its details and is about a guide',
    (action, details) => {
      expect(auditDetailsSchema(action).safeParse(details).success).toBe(true)
      expect(auditSubjectTypeOf(action)).toBe('guide')
    },
  )

  test('a guide subject is a row id', () => {
    expect(isAuditSubjectId('guide', ROW)).toBe(true)
    expect(isAuditSubjectId('guide', 'wifi-and-tv')).toBe(false)
  })

  test('guide_changed names fields only, from its own list', () => {
    const schema = auditDetailsSchema('guide_changed')
    for (const fields of [
      [],
      ['Wi-Fi password'],
      ['static_code'],
      ['title', 'title'],
    ]) {
      expect(schema.safeParse({ guideId: ROW, fields }).success).toBe(false)
    }
    expect(
      schema.safeParse({ guideId: ROW, fields: ['title'], title: 'Wi-Fi' })
        .success,
    ).toBe(false)
  })

  test('a title or a slug never rides along', () => {
    expect(
      auditDetailsSchema('guide_created').safeParse({
        guideId: ROW,
        slug: 'wifi',
      }).success,
    ).toBe(false)
    expect(
      auditDetailsSchema('guide_deleted').safeParse({ guideId: 'wifi' })
        .success,
    ).toBe(false)
  })
})
