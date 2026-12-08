// The guidebook (docs/data-model.md, "Guides and media"). Blocks hold media ids inside their JSON, so there is no media FK.
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'
import { apartment } from '#/modules/stays/schema'

export const GUIDE_CATEGORIES = [
  'building',
  'entrance',
  'area',
  'apartment',
] as const
export const GUIDE_VISIBILITIES = ['before_check_in', 'after_check_in'] as const
export const GUIDE_STATUSES = ['draft', 'published'] as const
export const GUIDE_BLOCK_TYPES = [
  'text',
  'steps',
  'video',
  'checklist',
  'info_card',
  'link_button',
] as const

export const guide = pgTable(
  'guide',
  {
    id: text().primaryKey(),
    slug: text().notNull().unique(),
    // Bilingual: { en, bg }.
    title: jsonb().notNull(),
    category: text().notNull(),
    // Empty = shared by both apartments.
    apartmentId: text('apartment_id').references(() => apartment.id, {
      onDelete: 'restrict',
    }),
    visibility: text().notNull().default('after_check_in'),
    status: text().notNull().default('draft'),
    sortOrder: integer('sort_order').notNull().default(0),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('guide_category_check', oneOf(table.category, GUIDE_CATEGORIES)),
    check(
      'guide_visibility_check',
      oneOf(table.visibility, GUIDE_VISIBILITIES),
    ),
    check('guide_status_check', oneOf(table.status, GUIDE_STATUSES)),
    index('guide_apartment_id_idx').on(table.apartmentId),
  ],
)

export const guideBlock = pgTable(
  'guide_block',
  {
    id: text().primaryKey(),
    // Blocks have no life outside their guide.
    guideId: text('guide_id')
      .notNull()
      .references(() => guide.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    type: text().notNull(),
    content: jsonb().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('guide_block_type_check', oneOf(table.type, GUIDE_BLOCK_TYPES)),
    index('guide_block_guide_sort_idx').on(table.guideId, table.sortOrder),
  ],
)
