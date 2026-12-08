// A time limit for a promise that may never settle (an OCR read whose worker the browser killed).

/** The task's result, or `fallback` when it takes longer than `ms` or fails. */
export function withHardStop<T>(
  task: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    task.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      },
    )
  })
}
