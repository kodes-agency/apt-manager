// Every `integration_state` key the app uses is in the registry (platform/state/keys.ts), every registry entry is
// still used, and nothing reads or writes the table around the store. Here, not in platform/, because it imports the
// owners of the keys from every layer.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { BEDS24_CREDITS_KEY } from '#/container'
import { CHAT_STATE_PREFIX } from '#/flows/code-chat-attempts'
import { COPY_DELETES_PREFIX } from '#/flows/copy-deletes'
import { PULL_CURSOR_KEY } from '#/flows/pull-bookings'
import { jobLastSuccessKey } from '#/flows/run-alert-checks'
import { PULL_FIRST_FAILURE_KEY } from '#/flows/scheduled/pull-failures'
import { BEDS24_ACCESS_TOKEN_KEY } from '#/integrations/beds24'
import { JOB_NAMES } from '#/modules/alerts'
import {
  ACCESS_CLEANUP_KEY,
  SWITCHBOT_CALLS_KEY,
} from '#/platform/state/integration-state'
import {
  STATE_KEYS,
  assertStateKeyPrefix,
  isStateKey,
} from '#/platform/state/keys'

const SRC = import.meta.dirname
const GRANT_ID = '019b0000-0000-7000-8000-000000000001'

/** Every non-test .ts/.tsx file under src/, as [path from src, text]. */
function sourceFiles(dir = SRC): ReadonlyArray<readonly [string, string]> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    if (
      !/\.tsx?$/.test(entry.name) ||
      /\.test(-support)?\.tsx?$/.test(entry.name)
    )
      return []
    return [[path.slice(SRC.length + 1), readFileSync(path, 'utf8')] as const]
  })
}

describe('integration_state keys in use', () => {
  test('every key the app reads or writes is registered', () => {
    const keys: ReadonlyArray<string> = [
      BEDS24_ACCESS_TOKEN_KEY,
      BEDS24_CREDITS_KEY,
      PULL_CURSOR_KEY,
      PULL_FIRST_FAILURE_KEY,
      SWITCHBOT_CALLS_KEY,
      ACCESS_CLEANUP_KEY,
      `${CHAT_STATE_PREFIX}${GRANT_ID}`,
      `${COPY_DELETES_PREFIX}${GRANT_ID}`,
      ...JOB_NAMES.map(jobLastSuccessKey),
    ]

    expect(keys.filter((key) => !isStateKey(key))).toEqual([])
    expect(() => {
      assertStateKeyPrefix(CHAT_STATE_PREFIX)
      assertStateKeyPrefix(COPY_DELETES_PREFIX)
    }).not.toThrow()
  })

  test('every registered key is still in use (no stale entries)', () => {
    const app = sourceFiles()
      .filter(([path]) => path !== 'platform/state/keys.ts')
      .map(([, text]) => text)
      .join('\n')
    const literalPart = (pattern: string) => pattern.split('*')[0] ?? pattern

    const unused = STATE_KEYS.filter(
      (pattern) =>
        !app.includes(`'${literalPart(pattern)}`) &&
        !app.includes(`\`${literalPart(pattern)}`),
    )

    expect(unused).toEqual([])
  })

  test('the table is read and written only through the store and the token store', () => {
    const direct = sourceFiles()
      .filter(([, text]) => /\bintegrationState\b/.test(text))
      .map(([path]) => path)

    expect(direct.sort()).toEqual([
      'integrations/beds24/postgres-token-store.ts',
      'platform/db/schema.ts',
      'platform/state/integration-state.ts',
    ])
  })
})
