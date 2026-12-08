// Owner settings, one row per key (docs/data-model.md, "Settings and places"). Each key has a Zod schema in this module.
import { jsonb, pgTable, text } from 'drizzle-orm/pg-core'
import { createdAt, updatedAt } from '#/platform/db/columns'

export const setting = pgTable('setting', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})
