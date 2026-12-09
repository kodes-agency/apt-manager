// The production build gives every guest server function its frozen id (src/server/guest/function-ids.ts), so a
// problem report queued offline on a guest's phone replays to a function that still exists after a deploy. The unit
// test next to the list checks the list against the source; this one checks the build against the list.
import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'
import { GUEST_FUNCTION_IDS } from '#/server/guest/function-ids'

const SERVER_MANIFEST = '.output/server/_ssr/ssr.mjs'

/** functionName → id, from the build's server function manifest. */
async function buildIds(): Promise<ReadonlyMap<string, readonly string[]>> {
  const source = await readFile(SERVER_MANIFEST, 'utf8')
  const ids = new Map<string, string[]>()
  for (const [, id, functionName] of source.matchAll(
    /"([^"]+)":\s*\{\s*functionName:\s*"(\w+)"/g,
  )) {
    ids.set(functionName, [...(ids.get(functionName) ?? []), id])
  }
  return ids
}

describe('guest server function ids in the build', () => {
  test('each guest function has exactly its frozen id', async () => {
    const ids = await buildIds()
    const inBuild = Object.keys(GUEST_FUNCTION_IDS).map((key) => {
      const functionName = key.split('--')[1] ?? ''
      return [key, ids.get(functionName) ?? []] as const
    })

    expect(Object.fromEntries(inBuild)).toEqual(
      Object.fromEntries(
        Object.entries(GUEST_FUNCTION_IDS).map(([key, id]) => [key, [id]]),
      ),
    )
  })
})
