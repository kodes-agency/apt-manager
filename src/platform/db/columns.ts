// Column pieces every table schema shares, so the conventions in docs/data-model.md live in one place.
import { sql } from 'drizzle-orm'
import { timestamp } from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'

export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

// The app sets it on every update made through Drizzle; raw SQL must set it by hand.
export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

// The body of a CHECK that lists the allowed values of a text column (our "enum").
// A null passes, as in any CHECK; the column's own NOT NULL decides whether null is allowed.
// The values are constants from our own code, never user input, so quoting them by hand is safe.
export function oneOf(column: AnyPgColumn, values: readonly string[]): SQL {
  const list = values.map((value) => sql.raw(`'${value}'`))
  return sql`${column} in (${sql.join(list, sql`, `)})`
}
