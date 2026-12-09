// CI guard for the expand/contract rule: a migration that removes or tightens something a running container may still
// use must say so on purpose with a marker comment in the same file:
//
//   -- contract-step: <why it is safe now, e.g. "column unused since the release of 2026-12-01">
//
// What counts, failing closed: every DROP statement; every ALTER TABLE clause except a plain ADD COLUMN (nullable or
// with a DEFAULT, no inline REFERENCES, UNIQUE, PRIMARY KEY or CHECK), a CHECK or FOREIGN KEY added NOT VALID (judged
// per clause), ALTER COLUMN ... SET DEFAULT and VALIDATE CONSTRAINT; CREATE INDEX on an existing table (it locks the
// table's writes while it builds); ALTER TYPE; and any other RENAME. A NOT NULL column without a DEFAULT would fail the
// old container's inserts; a CHECK or FOREIGN KEY without NOT VALID scans, and can fail on, old rows. ALTER TABLE and
// CREATE INDEX on a table that the same migration creates are not counted (a CREATE TABLE IF NOT EXISTS of a table an
// earlier migration made creates nothing). CONCURRENTLY always fails, marker or not: drizzle runs every pending
// migration in one transaction, where Postgres refuses it.
// It is a heuristic over the SQL text, not a parser: a migration it cannot judge needs a marker, with the reason.
//
// Only migrations ADDED by the current change are judged that way, so old migrations are never judged again. A
// migration that already existed and is CHANGED or DELETED by the change always fails, marker or not: a database
// that ran it will never run it again, so the edit would silently not happen there. On a pull request the change is
// everything since the merge base with the target branch, so a migration the pull request adds and later amends is
// still an added one. On a push it is everything since the head of the last successful CI run on master
// (`LAST_GREEN_SHA`, looked up by the workflow), so a migration stays judged until a run passes with it; with no
// green run it is everything since the previous tip of the branch; when that is unknown too, everything since the
// merge base with origin/master, and only when that is the current commit the previous commit. `chooseBase` says why.
// `--base <ref>` picks the base by hand.
//
// Plain Node and git, no dependencies: it runs in the "Migration checks" job before anything is installed matters.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MIGRATIONS_DIR = 'drizzle'
const MAIN_BRANCH = 'origin/master'
const NO_COMMIT = /^0+$/
const MARKER = /^[ \t]*--[ \t]*contract-step:[ \t]*(\S.*)$/im

/** A table name as written in SQL (quoted or not, maybe with a schema), reduced to its lower-case bare name. */
const IDENTIFIER = String.raw`(?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?`
const bareName = (identifier) =>
  identifier.split('.').pop().replace(/"/g, '').toLowerCase()

const ALTERED_TABLE = new RegExp(
  String.raw`^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${IDENTIFIER})`,
  'i',
)
const INDEXED_TABLE = new RegExp(
  String.raw`\bcreate\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:(?!on\b)${IDENTIFIER}\s+)?on\s+(?:only\s+)?(${IDENTIFIER})`,
  'i',
)
const CREATED_TABLE = new RegExp(
  String.raw`\bcreate\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(${IDENTIFIER})`,
  'gi',
)
/** The `alter table <name>` head of a statement whose quoted names are blanked to `""`. */
const ALTER_TABLE_HEAD =
  /^\s*alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:""|\w+)(?:\.(?:""|\w+))?\s*/i

/** The clauses of one ALTER TABLE statement: split at the commas that are not inside parentheses. */
function clausesOf(statement) {
  const clauses = []
  let depth = 0
  let from = 0
  for (let i = 0; i < statement.length; i += 1) {
    const char = statement[i]
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === ',' && depth === 0) {
      clauses.push(statement.slice(from, i))
      from = i + 1
    }
  }
  clauses.push(statement.slice(from))
  return clauses
    .map((clause) => clause.trim())
    .filter((clause) => clause !== '')
}

/** `ADD [COLUMN] <name> ...`: COLUMN is optional in Postgres, so anything after ADD that is not a constraint. */
const isAddColumn = (clause) =>
  /^add\s+(?!constraint\b|check\b|unique\b|primary\b|foreign\b|exclude\b)/i.test(
    clause,
  )
// The old container keeps inserting rows without the new column until it is stopped, and every such insert fails.
const isNotNullWithoutDefault = (clause) =>
  /\bnot\s+null\b/i.test(clause) &&
  !/\bdefault\b/i.test(clause) &&
  !/\bgenerated\b/i.test(clause)
// An inline constraint on a new column scans the old rows or builds an index under a lock.
const hasInlineConstraint = (clause) =>
  /\b(?:references|unique|primary|check)\b/i.test(clause)

/**
 * The only ALTER TABLE clauses that pass without a marker, each judged on its own (one NOT VALID clears only its own
 * clause). The guard fails closed: a form it does not know needs a marker with the reason, rather than a guess.
 */
const SAFE_CLAUSES = [
  (clause) =>
    isAddColumn(clause) &&
    !isNotNullWithoutDefault(clause) &&
    !hasInlineConstraint(clause),
  (clause) =>
    /^add\s+(?:constraint\s+\S+\s+)?(?:check|foreign\s+key)\b[\s\S]*\bnot\s+valid$/i.test(
      clause,
    ),
  (clause) => /^alter\s+(?:column\s+)?\S+\s+set\s+default\b/i.test(clause),
  (clause) => /^validate\s+constraint\b/i.test(clause),
]

/** Names for the clauses that need a marker, so the CI message says what it found. */
const CLAUSE_LABELS = [
  [/^drop\s+constraint\b/i, 'DROP CONSTRAINT'],
  [/^drop\b/i, 'DROP COLUMN'],
  [/^rename\b/i, 'RENAME'],
  [/^alter\s+(?:column\s+)?\S+\s+set\s+not\s+null\b/i, 'SET NOT NULL'],
  [/^alter\s+(?:column\s+)?\S+\s+drop\s+not\s+null\b/i, 'DROP NOT NULL'],
  [
    /^alter\s+(?:column\s+)?\S+\s+(?:set\s+data\s+)?type\b/i,
    'ALTER COLUMN TYPE',
  ],
  [/^alter\s+(?:column\s+)?\S+\s+drop\s+default\b/i, 'DROP DEFAULT'],
  [
    /^add\s+(?:constraint\s+\S+\s+)?check\b/i,
    'ADD CONSTRAINT CHECK without NOT VALID',
  ],
  [
    /^add\s+(?:constraint\s+\S+\s+)?foreign\s+key\b/i,
    'ADD FOREIGN KEY without NOT VALID',
  ],
  // Postgres has no NOT VALID for a unique constraint: it builds its index under a lock, so it needs a reason.
  [
    /^add\s+(?:constraint\s+\S+\s+)?(?:unique|primary\s+key)\b/i,
    'ADD UNIQUE or PRIMARY KEY constraint',
  ],
]

function clauseLabel(clause) {
  const known = CLAUSE_LABELS.find(([pattern]) => pattern.test(clause))
  if (known) return known[1]
  if (isAddColumn(clause) && isNotNullWithoutDefault(clause)) {
    return 'ADD COLUMN NOT NULL without DEFAULT'
  }
  if (isAddColumn(clause)) {
    return 'ADD COLUMN with an inline REFERENCES, UNIQUE, PRIMARY KEY or CHECK'
  }
  return `ALTER TABLE ... ${clause.split(/\s+/).slice(0, 2).join(' ').toUpperCase()} (a form the guard does not know to be safe)`
}

/**
 * Judges one statement. `code` has comments, strings and quoted names blanked; `isOnNewTable(pattern)` says whether
 * the table the pattern finds in the statement (with its names kept) is created by this same migration: a table that
 * is created empty in the same file is not used by the old container and cannot lock or scan anything.
 * `risky` needs a marker; `refused` fails even with one.
 */
function judgeStatement(code, isOnNewTable) {
  // Postgres refuses CONCURRENTLY inside a transaction, and drizzle runs every pending migration in one.
  if (/\bconcurrently\b/i.test(code)) {
    return {
      risky: [],
      refused: [
        'CONCURRENTLY (drizzle runs every pending migration in one transaction, where Postgres refuses it)',
      ],
    }
  }
  const drop = /^\s*drop\s+(materialized\s+view|\w+)/i.exec(code)
  if (drop) return { risky: [`DROP ${drop[1].toUpperCase()}`], refused: [] }
  const head = ALTER_TABLE_HEAD.exec(code)
  if (head) {
    if (isOnNewTable(ALTERED_TABLE)) return { risky: [], refused: [] }
    const clauses = clausesOf(code.slice(head[0].length))
    const risky = clauses
      .filter((clause) => !SAFE_CLAUSES.some((safe) => safe(clause)))
      .map(clauseLabel)
    return { risky, refused: [] }
  }
  if (/^\s*create\s+(?:unique\s+)?index\b/i.test(code)) {
    const risky = isOnNewTable(INDEXED_TABLE)
      ? []
      : ['CREATE INDEX on an existing table']
    return { risky, refused: [] }
  }
  if (/^\s*alter\s+type\b/i.test(code)) {
    return { risky: ['ALTER TYPE'], refused: [] }
  }
  if (/\brename\b/i.test(code)) return { risky: ['RENAME'], refused: [] }
  return { risky: [], refused: [] }
}

/** The SQL without comments and string literals, so a word inside either never counts as a statement. */
const withoutCommentsAndStrings = (sql) =>
  sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")

/** The SQL without comments and quoted text, so a word inside either never counts as a statement. */
export function codeOnly(sql) {
  return withoutCommentsAndStrings(sql).replace(/"(?:[^"]|"")*"/g, '""')
}

/** The bare names of the tables a migration creates (`CREATE TABLE`, also `IF NOT EXISTS`). */
export const tablesCreatedIn = (sql) =>
  [...withoutCommentsAndStrings(sql).matchAll(CREATED_TABLE)].map((match) =>
    bareName(match[1]),
  )

/**
 * What a migration does that needs a marker (`found`), what it does that cannot run at all (`refused`), and the
 * marker's reason (null when there is none). `earlierTables` are the tables earlier migrations create: a
 * `CREATE TABLE IF NOT EXISTS` of one of them makes nothing new, so it gives no exemption.
 */
export function reviewMigration(sql, earlierTables = new Set()) {
  const named = withoutCommentsAndStrings(sql)
  const createdTables = new Set(
    tablesCreatedIn(sql).filter((table) => !earlierTables.has(table)),
  )
  const judged = named.split(';').map((withNames) =>
    judgeStatement(codeOnly(withNames), (pattern) => {
      const table = pattern.exec(withNames)?.[1]
      return table !== undefined && createdTables.has(bareName(table))
    }),
  )
  const unique = (labels) => [...new Set(labels)]
  const reason = MARKER.exec(sql)?.[1]?.trim() ?? null
  return {
    found: unique(judged.flatMap((statement) => statement.risky)),
    refused: unique(judged.flatMap((statement) => statement.refused)),
    reason,
  }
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

const isCommitId = (value) =>
  /^[0-9a-f]{40}$/i.test(value ?? '') && !NO_COMMIT.test(value)

/**
 * The commit the current change starts from, and why, chosen from the environment and a few answers about the
 * repository (`repo`), so each case can be tested without git or the network. Throws when there is no base: a silent
 * pass would check nothing.
 *
 * On a push, the base is the head of the newest successful CI run on master (`LAST_GREEN_SHA`, which the workflow
 * looks up). The previous tip of the branch ("before") is not enough: Railway deploys a commit only when its own run
 * is green, so a commit whose guard failed is never deployed, but the next push compares with it, finds no migration
 * added since, goes green, and the risky migration deploys with it. A run cancelled by a newer push never judges its
 * commit at all. Against the last green commit, every migration not yet deployed is judged until a run passes, and
 * adding the marker to a migration that never went green is an edit to an added file, not to an old one.
 */
export function chooseBase(env, argv, repo) {
  const flag = argv.indexOf('--base')
  if (flag !== -1 && argv[flag + 1]) {
    return { sha: repo.resolve(argv[flag + 1]), why: '--base' }
  }
  if (env.GITHUB_EVENT_NAME === 'pull_request' && env.GITHUB_BASE_REF) {
    const target = `origin/${env.GITHUB_BASE_REF}`
    return {
      sha: repo.mergeBaseWithHead(target),
      why: `the merge base with ${target}`,
    }
  }
  const green = env.LAST_GREEN_SHA
  if (isCommitId(green) && repo.available(green)) {
    if (repo.isAncestorOfHead(green)) {
      return { sha: green, why: 'the head of the last successful CI run' }
    }
    // A force-push left the last green commit off the new history: everything after the common part counts.
    const common = repo.mergeBaseWithHead(green)
    if (common !== null) {
      return {
        sha: common,
        why: 'the merge base with the head of the last successful CI run (the history was rewritten)',
      }
    }
  }
  // No green run on record, or its commit is gone: the previous tip, also after a force-push.
  const before = env.BEFORE_SHA ?? ''
  if (isCommitId(before) && repo.available(before)) {
    return { sha: before, why: 'the previous tip of the branch' }
  }
  const mainBase = repo.mergeBaseWithHead(MAIN_BRANCH)
  if (mainBase !== null && mainBase !== repo.head()) {
    return { sha: mainBase, why: `the merge base with ${MAIN_BRANCH}` }
  }
  const parent = repo.parentOfHead()
  if (parent !== null) {
    return {
      sha: parent,
      why: 'the previous commit only (the previous tip is unknown)',
    }
  }
  throw new Error(
    'No base commit to compare with (is the history fetched? use fetch-depth: 0)',
  )
}

const succeeds = (args) => {
  try {
    git(args)
    return true
  } catch {
    return false
  }
}

/** The answers `chooseBase` needs, from git in the current directory. */
const gitRepo = {
  resolve: (ref) => git(['rev-parse', ref]),
  available: (sha) => commitExists(sha) || fetched(sha),
  isAncestorOfHead: (sha) =>
    succeeds(['merge-base', '--is-ancestor', sha, 'HEAD']),
  mergeBaseWithHead: (ref) =>
    commitExists(ref) && succeeds(['merge-base', ref, 'HEAD'])
      ? git(['merge-base', ref, 'HEAD'])
      : null,
  head: () => git(['rev-parse', 'HEAD']),
  parentOfHead: () =>
    commitExists('HEAD~1') ? git(['rev-parse', 'HEAD~1']) : null,
}

/** The base commit for the real run, named in the log with the reason it was chosen. */
export function baseCommit(env, argv) {
  const { sha, why } = chooseBase(env, argv, gitRepo)
  console.log(`Comparing with ${sha.slice(0, 7)}: ${why}`)
  return sha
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

/** The tables created by the migrations before `file`, in drizzle's order (the number prefix sorts by name). */
function tablesCreatedBefore(file) {
  const name = basename(file)
  return new Set(
    readdirSync(MIGRATIONS_DIR)
      .filter((other) => other.endsWith('.sql') && other < name)
      .flatMap((other) =>
        tablesCreatedIn(readFileSync(join(MIGRATIONS_DIR, other), 'utf8')),
      ),
  )
}

function reportChanged(changed) {
  for (const file of changed) {
    console.error(
      `${file}: an existing migration was changed or deleted. A database that ran it never runs it again; add a new migration instead.`,
    )
  }
}

function reportUnmarked(unmarked) {
  for (const { file, found } of unmarked) {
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
}

function main() {
  const base = baseCommit(process.env, process.argv.slice(2))
  const files = addedMigrations(base)
  const changed = changedMigrations(base)
  const unmarked = []
  const refused = []
  for (const file of files) {
    const review = reviewMigration(
      readFileSync(join(file), 'utf8'),
      tablesCreatedBefore(file),
    )
    if (review.found.length > 0 && review.reason === null) {
      unmarked.push({ file, found: review.found })
    }
    if (review.refused.length > 0) refused.push({ file, ...review })
  }
  console.log(
    `Checked ${files.length} migration(s) added and ${changed.length} changed since ${base.slice(0, 7)}`,
  )
  reportChanged(changed)
  for (const { file, refused: labels } of refused) {
    console.error(`${file}: ${labels.join(', ')}; a marker does not help`)
  }
  if (unmarked.length > 0) reportUnmarked(unmarked)
  if (changed.length + refused.length + unmarked.length > 0) {
    process.exitCode = 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
