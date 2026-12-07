// Structured server logs (Railway collects them): info on stdout, errors on stderr. Never request bodies or guest
// data: fields carry names, counts and durations only, and a database error is logged by its underlying cause,
// because the query error's own message includes the query and its values.
export type LogFields = Readonly<Record<string, string | number | boolean>>

function write(
  stream: NodeJS.WriteStream,
  line: Readonly<Record<string, unknown>>,
): void {
  stream.write(`${JSON.stringify({ ...line, at: new Date().toISOString() })}\n`)
}

export function logInfo(event: string, fields: LogFields = {}): void {
  write(process.stdout, { level: 'info', event, ...fields })
}

export function logError(
  event: string,
  error: unknown,
  fields: LogFields = {},
): void {
  const cause =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  const message = cause instanceof Error ? cause.message : 'unknown error'
  write(process.stderr, { level: 'error', event, ...fields, message })
}
