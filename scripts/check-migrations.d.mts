/** The few questions about the repository that choosing the base needs. */
export interface BaseRepo {
  resolve(ref: string): string
  /** The commit is in the clone, or could be fetched. */
  available(sha: string): boolean
  isAncestorOfHead(sha: string): boolean
  /** Null when the ref is unknown or shares no history with HEAD. */
  mergeBaseWithHead(ref: string): string | null
  head(): string
  parentOfHead(): string | null
}

export function chooseBase(
  env: Record<string, string | undefined>,
  argv: string[],
  repo: BaseRepo,
): { sha: string; why: string }

export function baseCommit(
  env: Record<string, string | undefined>,
  argv: string[],
): string

/** What needs a marker (`found`), what fails even with one (`refused`), and the marker's reason. */
export function reviewMigration(
  sql: string,
  earlierTables?: ReadonlySet<string>,
): {
  found: string[]
  refused: string[]
  reason: string | null
}

export function tablesCreatedIn(sql: string): string[]

export function codeOnly(sql: string): string
