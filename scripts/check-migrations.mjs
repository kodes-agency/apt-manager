// CI guard for the expand/contract rule: a migration that removes or tightens something a running container may still
// use must say so on purpose with a marker comment in the same file:
//
//   -- contract-step: <why it is safe now, e.g. "column unused since the release of 2026-12-01">
//
// What counts: DROP TABLE, DROP COLUMN, RENAME, SET NOT NULL, a column type change (ALTER COLUMN ... TYPE), DROP
// DEFAULT, and a CHECK added to an existing table without NOT VALID (it would scan, and can fail on, old rows).
//
// Only migrations ADDED by the current change are judged that way, so old migrations are never judged again. A
// migration that already existed and is CHANGED or DELETED by the change always fails, marker or not: a database
// that ran it will never run it again, so the edit would silently not happen there. On a pull request the change is
// everything since the merge base with the target branch, so a migration the pull request adds and later amends is
// still an added one. On a push it is everything since the previous tip of the branch; when that tip is unknown
// (zero, not fetched, or gone after a force-push and not fetchable) it is everything since the merge base with
// origin/master, and only when that is the current commit (a push to master itself) the previous commit.
// `--base <ref>` picks the base by hand.
//
// Plain Node and git, no dependencies: it runs in the "Migration checks" job before anything is installed matters.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MIGRATIONS_DIR = 'drizzle'
const MAIN_BRANCH = 'origin/master'
const NO_COMMIT = /^0+$/
const MARKER = /^[ \t]*--[ \t]*contract-step:[ \t]*(\S.*)$/im

/**
 * What makes a migration a contract step. Each test runs on one statement of the SQL, with comments and string
 * literals removed, so a statement's own words decide (a CHECK is fine when that same statement says NOT VALID).
 */
export const RISKY_STATEMENTS = [
  { label: 'DROP TABLE', test: (s) => /\bdrop\s+table\b/i.test(s) },
  { label: 'DROP COLUMN', test: (s) => /\bdrop\s+column\b/i.test(s) },
  { label: 'RENAME', test: (s) => /\brename\b/i.test(s) },
  { label: 'SET NOT NULL', test: (s) => /\bset\s+not\s+null\b/i.test(s) },
  {
    label: 'ALTER COLUMN TYPE',
    test: (s) => /\balter\s+column\s+\S+\s+(set\s+data\s+)?type\b/i.test(s),
  },
  { label: 'DROP DEFAULT', test: (s) => /\bdrop\s+default\b/i.test(s) },
  {
    label: 'ADD CONSTRAINT CHECK without NOT VALID',
    test: (s) =>
      /\badd\s+constraint\b[\s\S]*\bcheck\b/i.test(s) &&
      !/\bnot\s+valid\b/i.test(s),
  },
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
  const statements = codeOnly(sql).split(';')
  const found = RISKY_STATEMENTS.filter((risky) =>
    statements.some((statement) => risky.test(statement)),
  ).map((risky) => risky.label)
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

/** Fetches a commit the checkout did not bring (a tip replaced by a force-push); false when that is not possible. */
const fetched = (sha) => {
  try {
    git(['fetch', '--quiet', '--no-tags', 'origin', sha])
    return commitExists(sha)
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
  // The previous tip, also after a force-push: the diff against it is exactly what is new since that tip, which is
  // what was last deployed.
  const before = env.BEFORE_SHA ?? ''
  if (before !== '' && !NO_COMMIT.test(before)) {
    if (commitExists(before) || fetched(before)) return before
  }
  if (commitExists(MAIN_BRANCH)) {
    const mergeBase = git(['merge-base', MAIN_BRANCH, 'HEAD'])
    if (mergeBase !== git(['rev-parse', 'HEAD'])) return mergeBase
  }
  if (commitExists('HEAD~1')) {
    console.log(
      'The previous tip is unknown: checking only the migrations of the last commit.',
    )
    return git(['rev-parse', 'HEAD~1'])
  }
  throw new Error(
    'No base commit to compare with (is the history fetched? use fetch-depth: 0)',
  )
}

/** Migration files with the given git status letters between `base` and HEAD. */
function migrationsWithStatus(base, filter) {
  const out = git([
    'diff',
    '--name-only',
    '--no-renames',
    `--diff-filter=${filter}`,
    base,
    'HEAD',
    '--',
    `${MIGRATIONS_DIR}/*.sql`,
  ])
  return out === '' ? [] : out.split('\n')
}

/** Migration files added between `base` and HEAD. Renames count as an add, so a moved old file is looked at again. */
export const addedMigrations = (base) => migrationsWithStatus(base, 'A')

/** Migration files that existed at `base` and were changed or deleted since (a rename deletes the old name). */
export const changedMigrations = (base) => migrationsWithStatus(base, 'MD')

function main() {
  const base = baseCommit(process.env, process.argv.slice(2))
  const files = addedMigrations(base)
  const changed = changedMigrations(base)
  const failures = []
  for (const file of files) {
    const { found, reason } = reviewMigration(readFileSync(join(file), 'utf8'))
    if (found.length > 0 && reason === null) failures.push({ file, found })
  }
  console.log(
    `Checked ${files.length} migration(s) added and ${changed.length} changed since ${base.slice(0, 7)}`,
  )
  for (const file of changed) {
    console.error(
      `${file}: an existing migration was changed or deleted. A database that ran it never runs it again; add a new migration instead.`,
    )
  }
  if (changed.length > 0) process.exitCode = 1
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
  console.error(
    '(A code-list CHECK that drizzle re-creates with values only added is safe: say so in that comment.)',
  )
  process.exitCode = 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
