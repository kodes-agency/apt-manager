// A value or an error, returned across seams (adapters, parsers) instead of throwing, so the caller must look at
// both outcomes. Kept tiny on purpose: no map/chain helpers until code needs them.

export type Result<T, TError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: TError }

export function ok<T>(value: T): Result<T, never> {
  return Object.freeze({ ok: true, value })
}

export function err<TError>(error: TError): Result<never, TError> {
  return Object.freeze({ ok: false, error })
}
