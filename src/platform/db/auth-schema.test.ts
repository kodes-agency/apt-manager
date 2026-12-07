import { getAuthTables } from 'better-auth/db'
import { getTableColumns } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, test } from 'vitest'
import { createAuth } from '#/platform/auth/auth'
import * as authSchema from './auth-schema'

const auth = createAuth(drizzle.mock(), {
  secret: 's'.repeat(64),
  baseURL: 'https://admin.example.com',
})
const expected = getAuthTables(auth.options)
const tables: Record<string, PgTable> = authSchema

describe('Better Auth tables', () => {
  test('there is one Drizzle table per Better Auth model, and no other', () => {
    expect(Object.keys(tables).sort()).toEqual(Object.keys(expected).sort())
  })

  test.each(Object.entries(expected))(
    '%s has every field, with the same required flag',
    (model, definition) => {
      const columns = getTableColumns(tables[model])
      for (const [field, attributes] of Object.entries(definition.fields)) {
        expect(columns, `${model}.${field}`).toHaveProperty(field)
        expect(columns[field].notNull, `${model}.${field} required`).toBe(
          attributes.required === true,
        )
      }
      expect(columns.id.primary, `${model}.id`).toBe(true)
    },
  )
})
