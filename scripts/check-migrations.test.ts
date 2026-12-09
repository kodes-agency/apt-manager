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

  test('passes when the migration carries a contract-step marker with a reason', () => {
    commit({
      '0001_ok.sql':
        '-- contract-step: column unused since the release of 2026-12-01\nALTER TABLE a DROP COLUMN c;\n',
    })

    expect(run().code).toBe(0)
  })

  test('a marker without a reason does not count', () => {
    commit({ '0001_bad.sql': '-- contract-step:\nDROP TABLE a;\n' })

    expect(run().code).toBe(1)
  })

  test('words in comments and string literals are not statements', () => {
    commit({
      '0001_ok.sql':
        "-- we will drop column later\nALTER TABLE a ADD CONSTRAINT x CHECK (note <> 'rename me');\n",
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

  test('on a push it covers every commit since the previous tip', () => {
    const before = git('rev-parse', 'HEAD')
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })
    commit({ '0002_add.sql': 'ALTER TABLE a ADD COLUMN c text;\n' })

    expect(run([], { BEFORE_SHA: before }).code).toBe(1)
  })

  test('falls back to the previous commit when the previous tip is unknown', () => {
    commit({ '0001_bad.sql': 'DROP TABLE a;\n' })

    const unknown = '0000000000000000000000000000000000000000'
    expect(run([], { BEFORE_SHA: unknown }).code).toBe(1)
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

  test('a changed old migration is not an added one', () => {
    commit({ '0000_old.sql': 'ALTER TABLE a DROP COLUMN b; -- edited\n' })

    expect(run().code).toBe(0)
  })
})
