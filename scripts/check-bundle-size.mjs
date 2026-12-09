// CI guard for the size of the browser entry chunk (the script every page loads first), run after `pnpm build`.
// The entry is the script the build lists for the root route in the TanStack Start manifest; its gzip size must stay
// within BUDGET_BYTES. The budget is the size measured on 2026-12-09 (148,865 bytes, gzip level 9) plus about 10%.
// When a change really needs more, raise the number in the same commit and say why; when it shrinks a lot, lower it.
// Plain Node, no dependencies.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

export const BUDGET_BYTES = 164_000
const OUTPUT = '.output'
const MANIFEST_PREFIX = '_tanstack-start-manifest_'
const ROOT_SCRIPT =
  /scripts:\s*\[\{\s*attrs:\s*\{[^}]*?src:\s*"(\/assets\/[^"]+)"/

/** The public path of the entry script, e.g. /assets/index-DMf3N-Fg.js, from the built server manifest. */
export function entryScriptOf(manifestSource) {
  const match = ROOT_SCRIPT.exec(manifestSource)
  if (match === null) {
    throw new Error('No entry script found in the start manifest')
  }
  return match[1]
}

export function gzipBytes(buffer) {
  return gzipSync(buffer, { level: 9 }).length
}

function findManifest(output) {
  const server = join(output, 'server')
  const name = readdirSync(server).find((file) =>
    file.startsWith(MANIFEST_PREFIX),
  )
  if (name === undefined) throw new Error(`No start manifest in ${server}`)
  return join(server, name)
}

function main() {
  const entry = entryScriptOf(readFileSync(findManifest(OUTPUT), 'utf8'))
  const size = gzipBytes(readFileSync(join(OUTPUT, 'public', entry)))
  const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`
  console.log(
    `Entry chunk ${entry}: ${size} bytes gzip (${kib(size)}), budget ${BUDGET_BYTES} (${kib(BUDGET_BYTES)})`,
  )
  if (size > BUDGET_BYTES) {
    console.error(
      'The entry chunk is over its budget: load the new code lazily (a route chunk or a dynamic import), or raise BUDGET_BYTES in scripts/check-bundle-size.mjs with a reason.',
    )
    process.exitCode = 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
