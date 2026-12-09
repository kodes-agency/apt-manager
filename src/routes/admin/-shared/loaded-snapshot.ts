// What an owner form's save is checked against (decision 164). The form's inputs are filled once, when it mounts, but
// the page's data reloads after any save on the page (another card's, a guide's publish, a block's move). Taking those
// newer props as the save's version would let a form filled before another tab's save write over it. Pure, so it is
// unit-tested; use-loaded-snapshot.ts keeps it in React state.

/**
 * A version number or an ISO `updatedAt`, which grow with each save, or the values themselves; null when nothing is
 * saved yet.
 */
export type Version = string | number | null

export interface SnapshotRules<T> {
  /** The version a save sends back. */
  readonly versionOf: (load: T) => Version
  /** Whether two loads fill this form's inputs the same. */
  readonly isSameContent: (a: T, b: T) => boolean
}

/** Whether `a` was saved after `b`. Only asked of loads that fill the form the same, so never of two values. */
function isNewer(a: Version, b: Version): boolean {
  return a !== null && (b === null || a > b)
}

/**
 * The load the form's next save is checked against: `loaded` is the one it holds now, `current` the page's newest data.
 * The newest is taken only when that hides nothing from the owner: it is the same version with other content (the
 * version this form's own save wrote, whose stored content the reload brings), or a newer version that fills the
 * inputs the same (a later write that left these values as they were; a form records its own save with the content
 * the server answered as stored, so that write moves it on). A guide's publish and a block's
 * move keep the version, so they never get this far. Otherwise the form keeps the load its inputs came from, and a
 * save over a newer edit is refused.
 */
export function nextLoaded<T>(
  loaded: T,
  current: T,
  rules: SnapshotRules<T>,
): T {
  const version = rules.versionOf(current)
  const loadedVersion = rules.versionOf(loaded)
  const isSameContent = rules.isSameContent(current, loaded)
  if (version === loadedVersion) return isSameContent ? loaded : current
  return isSameContent && isNewer(version, loadedVersion) ? current : loaded
}
