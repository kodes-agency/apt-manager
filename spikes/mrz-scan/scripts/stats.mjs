// Anonymous test stats from the scanner pages, rebuilt field by field from an allowlist: counts, timings and enums,
// so no free text or personal data (names, numbers, dates, the name lines the review shows) can reach stats.jsonl.
// Pure, so it is tested without starting the server.

const ENUMS = {
  documentKind: ['unspecified', 'bg-id', 'bg-passport', 'eu-id', 'foreign-passport', 'other'],
  light: ['unspecified', 'daylight', 'indoor', 'low'],
  format: ['TD1', 'TD2', 'TD3', 'FRENCH_NATIONAL_ID', 'SWISS_DRIVING_LICENSE', 'FRENCH_DRIVING_LICENSE'],
  documentType: ['', 'PAS', 'ICA'],
  issueStatus: ['pending', 'skipped', 'notRequired', 'verified', 'unverified', 'none', 'timeout', 'error'],
  mode: ['photo', 'live'],
  doc: ['id', 'passport'],
  names: ['verified', 'partial', 'none', 'skipped', 'notNeeded'],
  issueSource: ['back', 'front', 'none'],
}
const FIELD_NAME = /^[a-zA-Z]{1,40}$/
const STRATEGY = /^[a-z0-9 %,]{1,40}$/i

const int = (value) => (Number.isInteger(value) && value >= 0 && value < 10_000_000 ? value : null)
const oneOf = (list, value) => (list.includes(value) ? value : null)
const fieldNames = (value) => (Array.isArray(value) ? value.filter((name) => typeof name === 'string' && FIELD_NAME.test(name)).slice(0, 20) : [])

/** The live scanner's flow figures: counts, timings and enums only. */
function sanitiseLive(live) {
  if (!live || typeof live !== 'object') return null
  const camera = live.camera && typeof live.camera === 'object' ? live.camera : {}
  return {
    doc: oneOf(ENUMS.doc, live.doc),
    camera: { width: int(camera.width), height: int(camera.height) },
    backMs: int(live.backMs),
    frontMs: int(live.frontMs),
    backFrames: int(live.backFrames),
    frontFrames: int(live.frontFrames),
    manual: live.manual === true,
    names: oneOf(ENUMS.names, live.names),
    issueSource: oneOf(ENUMS.issueSource, live.issueSource),
    nameFrames: int(live.nameFrames),
    nameAgreed: live.nameAgreed === true,
    namesCorrected: int(live.namesCorrected),
  }
}

/** Rebuild the stats from an allowlist so no free text or personal data can be stored. */
export function sanitiseStats(input) {
  const result = input && typeof input.result === 'object' && input.result
  return {
    mode: oneOf(ENUMS.mode, input.mode),
    userAgent: typeof input.userAgent === 'string' ? input.userAgent.slice(0, 200) : null,
    photo: input.photo && { width: int(input.photo.width), height: int(input.photo.height), type: typeof input.photo.type === 'string' && /^[a-z]+\/[a-z0-9.+-]+$/i.test(input.photo.type) ? input.photo.type : null },
    initMs: int(input.initMs),
    totalMs: int(input.totalMs),
    result: result ? { format: oneOf(ENUMS.format, result.format), valid: result.valid === true, invalidFields: fieldNames(result.invalidFields) } : null,
    documentType: oneOf(ENUMS.documentType, input.documentType),
    bulgarian: typeof input.bulgarian === 'boolean' ? input.bulgarian : null,
    warningCount: int(input.warningCount),
    documentKind: oneOf(ENUMS.documentKind, input.documentKind),
    light: oneOf(ENUMS.light, input.light),
    attempts: Array.isArray(input.attempts) ? input.attempts.slice(0, 10).map((a) => ({
      strategy: typeof a.strategy === 'string' && STRATEGY.test(a.strategy) ? a.strategy : null,
      ms: int(a.ms), format: oneOf(ENUMS.format, a.format), valid: a.valid === true, invalidFields: fieldNames(a.invalidFields),
    })) : [],
    // How the date-of-issue read ended and how long it took; never the date itself.
    issueDate: input.issueDate && typeof input.issueDate === 'object'
      ? { status: oneOf(ENUMS.issueStatus, input.issueDate.status), ms: int(input.issueDate.ms), passes: int(input.issueDate.passes) }
      : null,
    live: sanitiseLive(input.live),
  }
}
