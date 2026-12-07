// Structured server logs on stderr (Railway collects them). Never request bodies or guest data: a database error is
// logged by its underlying cause, because the query error's own message includes the query and its values.
export function logError(event: string, error: unknown): void {
  const cause =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  const message = cause instanceof Error ? cause.message : 'unknown error'
  process.stderr.write(
    `${JSON.stringify({ level: 'error', event, message, at: new Date().toISOString() })}\n`,
  )
}
