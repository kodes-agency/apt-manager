// Files in the Railway bucket (docs/data-model.md, "Guides and media").
import {
  bigint,
  check,
  integer,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'

export const MEDIA_KINDS = ['image', 'video'] as const
export const MEDIA_PURPOSES = ['guide', 'problem_report'] as const

export const media = pgTable(
  'media',
  {
    id: text().primaryKey(),
    // Random, so nobody can guess it.
    objectKey: text('object_key').notNull().unique(),
    kind: text().notNull(),
    purpose: text().notNull(),
    contentType: text('content_type').notNull(),
    bytes: bigint({ mode: 'number' }).notNull(),
    width: integer(),
    height: integer(),
    // Deleting a poster image leaves the video without one, not undeletable.
    posterMediaId: text('poster_media_id').references(
      (): AnyPgColumn => media.id,
      { onDelete: 'set null' },
    ),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('media_kind_check', oneOf(table.kind, MEDIA_KINDS)),
    check('media_purpose_check', oneOf(table.purpose, MEDIA_PURPOSES)),
  ],
)
