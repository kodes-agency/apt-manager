import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

const SCRIPT = fileURLToPath(new URL('./check-migrations.mjs', import.meta.url))

let repo: string

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
}

function commit(files: Record<string, string>): string {
  for (const [name, sql] of Object.entries(files)) {
    writeFileSync(join(repo, 'drizzle', name), sql)
  }
  git('add', '-A')
  git('commit', '-q', '-m', 'change')
  return git('rev-parse', 'HEAD')
}

function run(args: string[] = [], env: Record<string, string> = {}) {
  try {
    const stdout = execFileSync('node', [SCRIPT, ...args], {
      cwd: repo,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, stdout, stderr: '' }
  } catch (error) {
    const failed = error as { status: number; stdout: string; stderr: string }
    return { code: failed.status, stdout: failed.stdout, stderr: failed.stderr }
  }
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'check-migrations-'))
  mkdirSync(join(repo, 'drizzle'))
  git('init', '-q', '-b', 'master')
  git('config', 'user.email', 'ci@example.test')
  git('config', 'user.name', 'CI')
  git('config', 'commit.gpgsign', 'false')
  // An old migration that would fail the check: it must never be judged again.
  commit({ '0000_old.sql': 'ALTER TABLE a DROP COLUMN b;\n' })
})

afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('check-migrations', () => {
  test('passes for an additive migration', () => {
    commit({ '0001_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })

    expect(run().code).toBe(0)
  })

  test.each([
    ['DROP TABLE', 'DROP TABLE "a";'],
    ['DROP COLUMN', 'ALTER TABLE a DROP COLUMN c;'],
    ['RENAME', 'ALTER TABLE a RENAME COLUMN c TO d;'],
    ['SET NOT NULL', 'ALTER TABLE a ALTER COLUMN c SET NOT NULL;'],
    [
      'ADD CONSTRAINT CHECK without NOT VALID',
      'ALTER TABLE "a" ADD CONSTRAINT "a_c_check" CHECK ("a"."c" > 0);',
    ],
    [
      'ALTER COLUMN TYPE',
      'ALTER TABLE "a" ALTER COLUMN "c" SET DATA TYPE integer;',
    ],
    [
      'ALTER COLUMN TYPE',
      'ALTER TABLE a ALTER COLUMN c TYPE bigint USING c::bigint;',
    ],
    ['DROP DEFAULT', 'ALTER TABLE "a" ALTER COLUMN "c" DROP DEFAULT;'],
    [
      'ADD COLUMN NOT NULL without DEFAULT',
      'ALTER TABLE "a" ADD COLUMN "c" text NOT NULL;',
    ],
    [
      'ADD COLUMN NOT NULL without DEFAULT',
      'ALTER TABLE a ADD COLUMN ok integer DEFAULT 1, ADD COLUMN c integer NOT NULL;',
    ],
    ['DROP CONSTRAINT', 'ALTER TABLE "a" DROP CONSTRAINT "a_c_check";'],
    ['DROP INDEX', 'DROP INDEX "a_c_idx";'],
    ['DROP TYPE', 'DROP TYPE "kind";'],
    ['ALTER TYPE', 'ALTER TYPE "kind" ADD VALUE \'x\';'],
    [
      'ADD FOREIGN KEY without NOT VALID',
      'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("b_id") REFERENCES "b"("id");',
    ],
    [
      'ADD UNIQUE or PRIMARY KEY constraint',
      'ALTER TABLE "a" ADD CONSTRAINT "a_c_uq" UNIQUE("c");',
    ],
    [
      'ADD UNIQUE or PRIMARY KEY constraint',
      'ALTER TABLE "a" ADD PRIMARY KEY ("c");',
    ],
    [
      'CREATE INDEX on an existing table',
      'CREATE INDEX "a_c_idx" ON "a" USING btree ("c");',
    ],
    [
      'CREATE INDEX on an existing table',
      'CREATE UNIQUE INDEX IF NOT EXISTS a_c_uq ON public.a (c);',
    ],
  ])('fails for %s without a marker', (label, sql) => {
    commit({ '0001_bad.sql': `${sql}\n` })

    const result = run()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('0001_bad.sql')
    expect(result.stderr).toContain(label)
  })

  test('is case-insensitive and sees statements after a breakpoint', () => {
    commit({
      '0001_bad.sql':
        'select 1;\n--> statement-breakpoint\nalter table a drop column c;\n',
    })

    expect(run().code).toBe(1)
  })

  test.each([
    'ALTER TABLE a DROP COLUMN c;',
    'ALTER TABLE a ADD CONSTRAINT x CHECK (c > 0);',
    'ALTER TABLE a ALTER COLUMN c SET DATA TYPE integer;',
    'ALTER TABLE a ALTER COLUMN c DROP DEFAULT;',
  ])(
    'passes %s when the migration carries a contract-step marker with a reason',
    (sql) => {
      commit({
        '0001_ok.sql': `-- contract-step: safe since the release of 2026-12-01\n${sql}\n`,
      })

      expect(run().code).toBe(0)
    },
  )

  test.each([
    'ALTER TABLE "a" ADD COLUMN "c" text;',
    'ALTER TABLE "a" ADD COLUMN "c" text NOT NULL DEFAULT \'x\';',
    'ALTER TABLE "a" ADD COLUMN "c" integer DEFAULT 0 NOT NULL;',
    'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("b_id") REFERENCES "b"("id") NOT VALID;',
    'CREATE TABLE "a" ("c" text NOT NULL);',
  ])('passes %s without a marker', (sql) => {
    commit({ '0001_ok.sql': `${sql}\n` })

    expect(run().code).toBe(0)
  })

  test('CREATE INDEX CONCURRENTLY fails even with a marker, because drizzle runs migrations in one transaction', () => {
    commit({
      '0001_bad.sql':
        '-- contract-step: built without a write lock\nCREATE INDEX CONCURRENTLY "a_c_idx" ON "a" ("c");\n',
    })

    const result = run()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('0001_bad.sql')
    expect(result.stderr).toContain('one transaction')
  })

  test('a CREATE TABLE IF NOT EXISTS of a table an earlier migration made does not exempt its index', () => {
    commit({ '0001_table.sql': 'CREATE TABLE "s" ("id" integer);\n' })
    commit({
      '0002_again.sql':
        'CREATE TABLE IF NOT EXISTS "s" ("id" integer);\nCREATE INDEX "s_id_idx" ON "s" ("id");\n',
    })

    const result = run()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('CREATE INDEX on an existing table')
  })

  test('a constraint or index on a table the same migration creates needs no marker', () => {
    commit({
      '0001_new_table.sql': [
        'CREATE TABLE "fresh" ("id" uuid PRIMARY KEY, "a_id" uuid NOT NULL, "n" integer NOT NULL, "k" text);',
        'CREATE UNIQUE INDEX "fresh_k_uq" ON "fresh" USING btree ("k");',
        'ALTER TABLE "fresh" ADD CONSTRAINT "fresh_a_fk" FOREIGN KEY ("a_id") REFERENCES "a"("id");',
        'ALTER TABLE "fresh" ADD CONSTRAINT "fresh_n_uq" UNIQUE("n");',
      ].join('\n--> statement-breakpoint\n'),
    })

    expect(run().code).toBe(0)
  })

  test('the same statements on a table another migration made still need a marker', () => {
    commit({
      '0001_old_table.sql':
        'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("b_id") REFERENCES "b"("id");\n',
    })

    expect(run().stderr).toContain('ADD FOREIGN KEY without NOT VALID')
  })

  test.each([
    'ALTER TABLE a ADD COLUMN c text NOT NULL;',
    'ALTER TABLE a DROP CONSTRAINT x;',
    'DROP INDEX x;',
    'DROP TYPE x;',
    "ALTER TYPE x ADD VALUE 'y';",
    'ALTER TABLE a ADD CONSTRAINT x FOREIGN KEY (b) REFERENCES b (id);',
    'ALTER TABLE a ADD CONSTRAINT x UNIQUE (b);',
    'CREATE INDEX x ON a (b);',
  ])('passes %s when the migration carries a marker with a reason', (sql) => {
    commit({
      '0001_ok.sql': `-- contract-step: the table is empty, nothing reads it yet\n${sql}\n`,
    })

    expect(run().code).toBe(0)
  })

  test('a CHECK added NOT VALID needs no marker, each statement on its own', () => {
    commit({
      '0001_ok.sql':
        'ALTER TABLE a ADD CONSTRAINT x CHECK (c > 0) NOT VALID;--> statement-breakpoint\nALTER TABLE b ADD CONSTRAINT y CHECK (d > 0) not valid;\n',
    })
    expect(run().code).toBe(0)

    commit({
      '0002_bad.sql':
        'ALTER TABLE a ADD CONSTRAINT x2 CHECK (c > 0) NOT VALID;\nALTER TABLE b ADD CONSTRAINT y2 CHECK (d > 0);\n',
    })
    expect(run().code).toBe(1)
  })

  test('a marker without a reason does not count', () => {
    commit({ '0001_bad.sql': '-- contract-step:\nDROP TABLE a;\n' })

    expect(run().code).toBe(1)
  })

  test('words in comments and string literals are not statements', () => {
    commit({
      '0001_ok.sql':
        "-- we will drop column later\nALTER TABLE a ADD CONSTRAINT x CHECK (note <> 'rename me; drop default') NOT VALID;\n",
    })

    expect(run().code).toBe(0)
  })

  test('checks only migrations added since the previous commit on a push', () => {
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
    const before = git('rev-parse', 'HEAD')
    commit({ '0002_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })

    expect(run([], { BEFORE_SHA: before }).code).toBe(0)
    expect(run().code).toBe(0)
  })

  test('on a push, a red commit stays red under a later push: the base is the last green run, not the previous tip', () => {
    const green = git('rev-parse', 'HEAD')
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
    const red = git('rev-parse', 'HEAD')
    commit({ '0002_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })

    const result = run([], { LAST_GREEN_SHA: green, BEFORE_SHA: red })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('0001_bad.sql')
  })

  test('on a push, adding the marker to a migration that never went green counts as fixing it, not as editing an old one', () => {
    const green = git('rev-parse', 'HEAD')
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
    const red = git('rev-parse', 'HEAD')
    commit({
      '0001_bad.sql':
        '-- contract-step: nothing reads table a since the release of 2026-12-01\nDROP TABLE a;\n',
    })

    expect(run([], { LAST_GREEN_SHA: green, BEFORE_SHA: red }).code).toBe(0)
  })

  test('on a push it covers every commit since the previous tip', () => {
    const before = git('rev-parse', 'HEAD')
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
    commit({ '0002_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })

    expect(run([], { BEFORE_SHA: before }).code).toBe(1)
  })

  test('falls back to the previous commit when the previous tip is unknown and there is no origin/master', () => {
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })

    const unknown = '0000000000000000000000000000000000000000'
    expect(run([], { BEFORE_SHA: unknown }).code).toBe(1)
  })

  test.each([
    ['zero', '0000000000000000000000000000000000000000'],
    ['missing', '1234567890123456789012345678901234567890'],
    ['not given', ''],
  ])(
    'with the previous tip %s, compares with the merge base of origin/master, not only the last commit',
    (_, before) => {
      git('update-ref', 'refs/remotes/origin/master', 'HEAD')
      git('checkout', '-q', '-b', 'feature')
      commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
      commit({ '0002_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })

      const result = run([], { BEFORE_SHA: before })

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('0001_bad.sql')
    },
  )

  test('after a force-push, compares with the previous tip itself, so a rewritten commit is checked', () => {
    const start = git('rev-parse', 'HEAD')
    commit({ '0001_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })
    const before = git('rev-parse', 'HEAD')
    git('reset', '-q', '--hard', start)
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
    commit({ '0002_add.sql': 'ALTER TABLE a ADD COLUMN d text;\n' })

    const result = run([], { BEFORE_SHA: before })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('0001_bad.sql')
  })

  test('on a pull request compares with the merge base of the target branch', () => {
    git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    git('checkout', '-q', '-b', 'feature')
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
    commit({ '0002_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })

    const result = run([], {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_BASE_REF: 'master',
    })

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('0001_bad.sql')
  })

  test('a changed old migration fails, even with a marker', () => {
    commit({
      '0000_old.sql':
        '-- contract-step: tidy-up\nALTER TABLE a DROP COLUMN b; -- edited\n',
    })

    const result = run()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('0000_old.sql')
    expect(result.stderr).toContain('changed')
  })

  test('a deleted old migration fails', () => {
    git('rm', '-q', 'drizzle/0000_old.sql')
    git('commit', '-q', '-m', 'remove')

    const result = run()

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('0000_old.sql')
  })

  test('a migration new to the pull request that a later commit amends counts as added, with its final text', () => {
    git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    git('checkout', '-q', '-b', 'feature')
    commit({ '0001_new.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })
    commit({
      '0001_new.sql':
        "ALTER TABLE a ADD COLUMN c text;\nALTER TABLE a ADD CONSTRAINT x CHECK (c <> '') NOT VALID;\n",
    })
    const pr = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'master' }

    expect(run([], pr).code).toBe(0)

    commit({
      '0001_new.sql':
        "ALTER TABLE a ADD COLUMN c text;\nALTER TABLE a ADD CONSTRAINT x CHECK (c <> '');\n",
    })
    expect(run([], pr).code).toBe(1)
  })
})
