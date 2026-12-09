// The common frame of the `record:<vendor>` scripts: refuse production (or, for a vendor with only a live account, a
// run that has not said it knows that), check the needed variables are there, let the vendor script make its calls
// through a recording fetch, then redact every kept exchange, refuse to write anything if a leak check fails, and write
// `test/fixtures/<vendor>/recorded/<name>.json`. Secrets and replies are never printed. `--dry-run` makes the calls
// and runs the checks but writes nothing.
import { writeExchange } from '../../test/support/exchange'
import type { Exchange } from '../../test/support/exchange'
import { environmentLabel, liveAccountRefusal, refusalReason } from './guard'
import type { RecordingAccount } from './guard'
import { createRecorder, toExchange } from './recorder'
import type { Captured, Recorder } from './recorder'
import { findLeaks, redactExchange } from './redact'
import type { RedactionPlan } from './redact'

export interface RecordingSession {
  readonly env: NodeJS.ProcessEnv
  readonly args: readonly string[]
  readonly recorder: Recorder
  /** Keeps one captured call under an exchange name; `checks` are facts the script verified live. */
  readonly keep: (
    name: string,
    captured: Captured | undefined,
    checks?: Record<string, string>,
  ) => void
}

export interface RecordingResult {
  /** Real identifiers to swap for fixture ids in every kept exchange. */
  readonly pseudonyms?: ReadonlyMap<string, string>
  /** Values the script itself made up and sent (a PIN): removed from every kept exchange like the credentials. */
  readonly extraSecrets?: readonly string[]
}

export interface RecordingSpec {
  readonly vendor: string
  /** Whose credentials the run uses (scripts/record/guard.ts); staging unless the vendor has only a live account. */
  readonly account?: RecordingAccount
  /** Variables that must be set (their values are secrets or account identifiers; only the names are printed). */
  readonly requiredVars: readonly string[]
  /** Variables whose values are removed from every kept exchange. */
  readonly secretVars: readonly string[]
  /** Every exchange name the contract suites know for this vendor. */
  readonly knownNames: readonly string[]
  readonly plan: Omit<RedactionPlan, 'secrets' | 'pseudonyms'>
  readonly run: (session: RecordingSession) => Promise<RecordingResult | void>
}

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

export async function runRecording(spec: RecordingSpec): Promise<void> {
  const args = process.argv.slice(2)
  const account = spec.account ?? 'staging'
  const refusal =
    account === 'live'
      ? liveAccountRefusal(spec.vendor, args)
      : refusalReason(process.env)
  if (refusal !== null) stop(`Refusing to record: ${refusal}`)
  if (account === 'live')
    console.log(`Recording from the live ${spec.vendor} account.`)
  const missing = spec.requiredVars.filter((name) => !process.env[name])
  if (missing.length > 0) stop(`Missing variables: ${missing.join(', ')}`)

  const recorder = createRecorder()
  const kept: Array<{
    name: string
    captured: Captured
    checks?: Record<string, string>
  }> = []
  const session: RecordingSession = {
    env: process.env,
    args,
    recorder,
    keep: (name, captured, checks) => {
      if (!spec.knownNames.includes(name))
        stop(`Unknown exchange name: ${name}`)
      if (captured === undefined) stop(`Nothing was captured for ${name}`)
      kept.push({ name, captured, ...(checks === undefined ? {} : { checks }) })
    },
  }
  const result = (await spec.run(session)) ?? {}

  const plan: RedactionPlan = {
    ...spec.plan,
    secrets: [
      ...spec.secretVars.flatMap((name) => process.env[name] ?? []),
      ...(result.extraSecrets ?? []),
    ],
    ...(result.pseudonyms === undefined
      ? {}
      : { pseudonyms: result.pseudonyms }),
  }
  const recordedAt = new Date().toISOString()
  const finished = kept.map(({ name, captured, checks }) => {
    const meta: Exchange['meta'] = {
      source: 'recorded',
      recordedAt,
      environment: environmentLabel(account, process.env),
      ...(checks === undefined ? {} : { checks }),
    }
    return { name, exchange: redactExchange(toExchange(captured, meta), plan) }
  })
  const leaking = finished.flatMap(({ name, exchange }) => {
    const leaks = findLeaks(exchange, plan)
    return leaks.length === 0 ? [] : [`${name}: ${leaks.join(', ')}`]
  })
  if (leaking.length > 0) {
    stop(`Nothing written: a leak check failed.\n${leaking.join('\n')}`)
  }
  for (const { name, exchange } of finished) {
    if (args.includes('--dry-run')) {
      console.log(`would write ${spec.vendor}/${name}`)
    } else {
      console.log(`wrote ${writeExchange(spec.vendor, name, exchange)}`)
    }
  }
  const notKept = spec.knownNames.filter((n) => !kept.some((k) => k.name === n))
  if (notKept.length > 0) {
    console.log(
      `Not recorded by this run (the handwritten stand-in stays): ${notKept.join(', ')}`,
    )
  }
}
