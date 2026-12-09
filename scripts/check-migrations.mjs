// CI guard for the expand/contract rule: a migration that removes or tightens something a running container may still
// use (DROP TABLE, DROP COLUMN, RENAME, SET NOT NULL) must say so on purpose with a marker comment in the same file:
//
//   -- contract-step: <why it is safe now, e.g. "column unused since the release of 2026-12-01">
//
// Only migrations ADDED by the current change are checked, so old migrations are never judged again. On a pull
// request the change is everything since the merge base with the target branch; on a push it is everything since the
// previous tip of the branch (or the previous commit when that is unknown). `--base <ref>` picks the base by hand.
//
// Plain Node and git, no dependencies: it runs in the "Migration checks" job before anything is installed matters.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MIGRATIONS_DIR = 'drizzle'
const NO_COMMIT = /^0+$/
const MARKER = /^[ \t]*--[ \t]*contract-step:[ \t]*(\S.*)$/im

/** What makes a migration a contract step. Matched on the SQL with comments and string literals removed. */
export const RISKY_STATEMENTS = [
  { label: 'DROP TABLE', pattern: /\bdrop\s+table\b/i },
  { label: 'DROP COLUMN', pattern: /\bdrop\s+column\b/i },
  { label: 'RENAME', pattern: /\brename\b/i },
  { label: 'SET NOT NULL', pattern: /\bset\s+not\s+null\b/i },
]

/** The SQL without comments and quoted text, so a word inside either never counts as a statement. */
export function codeOnly(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
}

/** The labels of the risky statements in a migration, and the acknowledgement reason (null when there is none). */
export function reviewMigration(sql) {
  const code = codeOnly(sql)
  const found = RISKY_STATEMENTS.filter((s) => s.pattern.test(code)).map(
    (s) => s.label,
  )
  const reason = MARKER.exec(sql)?.[1]?.trim() ?? null
  return { found, reason }
}

const git = (args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

const commitExists = (ref) => {
  try {
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
    return true
  } catch {
    return false
  }
}

/** The commit the current change starts from. Throws when it cannot be found: a silent pass would check nothing. */
export function baseCommit(env, argv) {
  const flag = argv.indexOf('--base')
  if (flag !== -1 && argv[flag + 1]) return git(['rev-parse', argv[flag + 1]])
  if (env.GITHUB_EVENT_NAME === 'pull_request' && env.GITHUB_BASE_REF) {
    return git(['merge-base', `origin/${env.GITHUB_BASE_REF}`, 'HEAD'])
  }
  const before = env.BEFORE_SHA ?? ''
  if (before !== '' && !NO_COMMIT.test(before) && commitExists(before)) {
    return before
  }
  if (commitExists('HEAD~1')) return git(['rev-parse', 'HEAD~1'])
  throw new Error(
    'No base commit to compare with (is the history fetched? use fetch-depth: 0)',
  )
}

/** Migration files added between `base` and HEAD. Renames count as an add, so a moved old file is looked at again. */
export function addedMigrations(base) {
  const out = git([
    'diff',
    '--name-only',
    '--no-renames',
    '--diff-filter=A',
    base,
    'HEAD',
    '--',
    `${MIGRATIONS_DIR}/*.sql`,
  ])
  return out === '' ? [] : out.split('\n')
}

function main() {
  const base = baseCommit(process.env, process.argv.slice(2))
  const files = addedMigrations(base)
  const failures = []
  for (const file of files) {
    const { found, reason } = reviewMigration(readFileSync(join(file), 'utf8'))
    if (found.length > 0 && reason === null) failures.push({ file, found })
  }
  console.log(
    `Checked ${files.length} migration(s) added since ${base.slice(0, 7)}`,
  )
  if (failures.length === 0) return
  for (const { file, found } of failures) {
    console.error(`${file}: ${found.join(', ')} without a contract-step marker`)
  }
  console.error(
    'A migration that drops, renames or tightens something must follow expand/contract: ship the code that stops using it first.',
  )
  console.error(
    'When that is done, add a comment to the migration: -- contract-step: <reason it is safe now>',
  )
  process.exitCode = 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
