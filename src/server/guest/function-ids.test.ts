import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { GUEST_FUNCTION_IDS, guestFunctionId } from './function-ids'

const GUEST_DIR = import.meta.dirname

/** `<file>--<name>_createServerFn_handler` for every server function the guest files define, as Start names them. */
function guestFunctionsInSource(): readonly string[] {
  return readdirSync(GUEST_DIR)
    .filter(
      (name) => name.endsWith('.ts') && !/\.test(-support)?\.ts$/.test(name),
    )
    .flatMap((name) => {
      const text = readFileSync(join(GUEST_DIR, name), 'utf8')
      return [...text.matchAll(/\bconst (\w+) = createServerFn\(/g)].map(
        ([, variable]) =>
          `src/server/guest/${name}--${variable}_createServerFn_handler`,
      )
    })
    .sort()
}

describe('pinned guest server function ids', () => {
  test('every guest server function has a frozen id, and every frozen id a function', () => {
    // A new, renamed or moved guest function must be added here on purpose. Keep the id of a renamed or moved one:
    // problem reports queued offline on a guest's phone replay to that id after the deploy.
    expect(Object.keys(GUEST_FUNCTION_IDS).sort()).toEqual(
      guestFunctionsInSource(),
    )
  })

  test('a guest function gets its frozen id; anything else keeps the default', () => {
    expect(
      guestFunctionId({
        filename: 'src/server/guest/problems.ts',
        functionName: 'sendProblemReportFn_createServerFn_handler',
      }),
    ).toBe('ab6349ea46bea88a034a058dc0ed97e1d88ef913d6247c723c151541de52e175')
    expect(
      guestFunctionId({
        filename: 'src/server/admin/esti.ts',
        functionName: 'exportEstiFn_createServerFn_handler',
      }),
    ).toBeUndefined()
  })

  test('ids are what Start accepts in a URL segment', () => {
    for (const id of Object.values(GUEST_FUNCTION_IDS)) {
      expect(id).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(new Set(Object.values(GUEST_FUNCTION_IDS)).size).toBe(
      Object.keys(GUEST_FUNCTION_IDS).length,
    )
  })
})
