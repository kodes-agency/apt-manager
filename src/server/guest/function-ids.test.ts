import { describe, expect, test } from 'vitest'
import {
  GUEST_DIR,
  scanServerFns,
  scanSource,
} from '../../../test/support/server-fn-scan'
import type { ScanResult } from '../../../test/support/server-fn-scan'
import { GUEST_FUNCTION_IDS, guestFunctionId } from './function-ids'

const ROOT = new URL('../../../', import.meta.url).pathname

/** `<file>--<name>_createServerFn_handler` for every server function in the guest folder, as Start names them. */
function guestKeys(scan: ScanResult): readonly string[] {
  return scan.functions
    .filter((fn) => fn.file.startsWith(GUEST_DIR))
    .map((fn) => `${fn.file}--${fn.name}_createServerFn_handler`)
    .sort()
}

const MOVED_OR_RENAMED =
  'If a guest function moved or was renamed, do NOT delete its entry: change the key to the new place and keep ' +
  'the OLD id value under the new key. The id is the URL the function answers on, and problem reports queued ' +
  "offline on guests' phones replay to the old one; deleting the entry gives the function a new URL and breaks " +
  'those reports after the next deploy. Delete an entry only for a function that is gone for good, and then only ' +
  'after the outbox has expired (14 days).'

describe('pinned guest server function ids', () => {
  const found = guestKeys(scanServerFns(ROOT))
  const pinned = Object.keys(GUEST_FUNCTION_IDS).sort()

  test('every guest server function has a frozen id', () => {
    expect(
      found.filter((key) => !pinned.includes(key)),
      'These guest functions have no pinned id. Add an entry for each (a new function can take any unused ' +
        `64-hex id). ${MOVED_OR_RENAMED}`,
    ).toEqual([])
  })

  test('every frozen id still has its function', () => {
    expect(
      pinned.filter((key) => !found.includes(key)),
      `These pinned ids have no function at that key. ${MOVED_OR_RENAMED}`,
    ).toEqual([])
  })

  test('finds a declaration that Prettier wraps onto several lines', () => {
    const wrapped = `
      import { createServerFn } from '@tanstack/react-start'
      export const aVeryLongGuestFunctionNameThatForcesAWrap =
        createServerFn({ method: 'POST' })
          .handler(() => 1)`
    expect(
      guestKeys(scanSource('src/server/guest/wrapped.ts', wrapped)),
    ).toEqual([
      'src/server/guest/wrapped.ts--aVeryLongGuestFunctionNameThatForcesAWrap_createServerFn_handler',
    ])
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
