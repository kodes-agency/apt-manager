import { describe, expect, test } from 'vitest'
import { reviewMigration, tablesCreatedIn } from './check-migrations.mjs'

const flagged = (sql: string, earlierTables: string[] = []) =>
  reviewMigration(sql, new Set(earlierTables)).found

describe('the migration guard fails closed', () => {
  // Valid Postgres forms that drizzle-kit never writes but a hand-written migration may.
  test.each([
    ['DROP without COLUMN', 'ALTER TABLE "s" DROP "c";'],
    ['ALTER c TYPE without COLUMN', 'ALTER TABLE "s" ALTER "c" TYPE text;'],
    [
      'ALTER c SET DATA TYPE without COLUMN',
      'ALTER TABLE "s" ALTER "c" SET DATA TYPE text;',
    ],
    ['ADD c NOT NULL without COLUMN', 'ALTER TABLE "s" ADD "c" text NOT NULL;'],
    ['ADD CHECK without CONSTRAINT', 'ALTER TABLE "s" ADD CHECK (x > 0);'],
    [
      'two CHECKs, only the first NOT VALID',
      'ALTER TABLE "s" ADD CONSTRAINT a CHECK (x>0) NOT VALID, ADD CONSTRAINT b CHECK (y>0);',
    ],
    [
      'two foreign keys, only the first NOT VALID',
      'ALTER TABLE "s" ADD CONSTRAINT a FOREIGN KEY (x) REFERENCES p(id) NOT VALID, ADD CONSTRAINT b FOREIGN KEY (y) REFERENCES p(id);',
    ],
    [
      'ADD COLUMN with an inline REFERENCES',
      'ALTER TABLE "s" ADD COLUMN b uuid REFERENCES p(id);',
    ],
    [
      'ADD COLUMN with an inline UNIQUE',
      'ALTER TABLE "s" ADD COLUMN b uuid UNIQUE;',
    ],
    [
      'ADD COLUMN with an inline CHECK',
      'ALTER TABLE "s" ADD COLUMN b int CHECK (b > 0);',
    ],
    [
      'ADD EXCLUDE',
      'ALTER TABLE "s" ADD CONSTRAINT e EXCLUDE USING gist (r WITH &&);',
    ],
    ['DROP VIEW', 'DROP VIEW v;'],
    ['DROP MATERIALIZED VIEW', 'DROP MATERIALIZED VIEW v;'],
    ['DROP SEQUENCE', 'DROP SEQUENCE q;'],
    ['DROP SCHEMA', 'DROP SCHEMA x CASCADE;'],
    ['DROP FUNCTION', 'DROP FUNCTION f();'],
    ['DROP TRIGGER', 'DROP TRIGGER tr ON s;'],
    [
      'ADD CONSTRAINT x NOT NULL c (Postgres 18)',
      'ALTER TABLE "s" ADD CONSTRAINT x NOT NULL c;',
    ],
    ['DROP NOT NULL', 'ALTER TABLE "s" ALTER COLUMN "c" DROP NOT NULL;'],
    ['an ALTER TABLE form it does not know', 'ALTER TABLE "s" SET UNLOGGED;'],
  ])('flags %s', (_, sql) => {
    expect(flagged(sql)).not.toEqual([])
  })

  test.each([
    'ALTER TABLE "s" ADD COLUMN "c" text;',
    'ALTER TABLE "s" ADD "c" text;',
    'ALTER TABLE "s" ADD COLUMN IF NOT EXISTS "c" integer DEFAULT 0 NOT NULL;',
    'ALTER TABLE "s" ADD CONSTRAINT "k" CHECK ("s"."x" > 0) NOT VALID;',
    'ALTER TABLE "s" ADD CONSTRAINT a CHECK (x>0) NOT VALID, ADD CONSTRAINT b CHECK (y>0) NOT VALID;',
    'ALTER TABLE "s" ADD CONSTRAINT "f" FOREIGN KEY ("p") REFERENCES "public"."p"("id") ON DELETE no action ON UPDATE no action NOT VALID;',
    'ALTER TABLE "s" ALTER COLUMN "c" SET DEFAULT 0;',
    'ALTER TABLE "s" ALTER "c" SET DEFAULT \'x\';',
    'ALTER TABLE "s" VALIDATE CONSTRAINT "k";',
    'CREATE TABLE "t" ("id" uuid PRIMARY KEY, "n" integer NOT NULL CHECK ("n" > 0));',
  ])('passes %s', (sql) => {
    expect(flagged(sql)).toEqual([])
  })

  test('refuses CONCURRENTLY even with a marker: drizzle runs every pending migration in one transaction', () => {
    const result = reviewMigration(
      '-- contract-step: built without a lock\nCREATE INDEX CONCURRENTLY "i" ON "s" ("c");',
    )

    expect(result.reason).not.toBeNull()
    expect(result.refused.join(' ')).toMatch(/one transaction/)
  })

  test('any ALTER TABLE clause on a table the same migration creates is exempt', () => {
    expect(
      flagged(
        'CREATE TABLE "fresh" ("id" uuid, "n" integer);\nALTER TABLE "fresh" ADD CONSTRAINT "n_check" CHECK ("fresh"."n" > 0), ADD CONSTRAINT "u" UNIQUE ("n");\nCREATE INDEX "i" ON "fresh" ("n");',
      ),
    ).toEqual([])
  })

  test('CREATE TABLE IF NOT EXISTS of a table an earlier migration made is not a new table', () => {
    const sql =
      'CREATE TABLE IF NOT EXISTS "s" (id int);\nCREATE INDEX "i" ON "s" ("id");\nALTER TABLE "s" ADD CONSTRAINT f FOREIGN KEY (id) REFERENCES p(id);'

    expect(flagged(sql, ['s'])).toEqual([
      'CREATE INDEX on an existing table',
      'ADD FOREIGN KEY without NOT VALID',
    ])
    expect(flagged(sql)).toEqual([])
  })

  test('finds the tables a migration creates, quoted, unquoted and with a schema', () => {
    expect(
      tablesCreatedIn(
        'CREATE TABLE "a" (id int);\ncreate table if not exists public."B" (id int);\n-- CREATE TABLE c\nCREATE UNLOGGED TABLE d (id int);',
      ),
    ).toEqual(['a', 'b', 'd'])
  })
})
