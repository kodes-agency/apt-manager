import { describe, expect, test } from 'vitest'
import { BUDGET_BYTES, entryScriptOf, gzipBytes } from './check-bundle-size.mjs'

const MANIFEST = `var tsrStartManifest = () => ({ routes: {
  __root__: {
    children: ["/"],
    css: ["/assets/index-B3aJY4Uh.css"],
    preloads: ["/assets/index-DMf3N-Fg.js"],
    scripts: [{ attrs: {
      type: "module",
      async: !0,
      src: "/assets/index-DMf3N-Fg.js"
    } }]
  },
  "/": { preloads: ["/assets/routes-BY70c2aZ.js"] }
} })`

describe('check-bundle-size', () => {
  test('finds the entry script of the root route in the manifest', () => {
    expect(entryScriptOf(MANIFEST)).toBe('/assets/index-DMf3N-Fg.js')
  })

  test('refuses a manifest without an entry script instead of passing', () => {
    expect(() => entryScriptOf('var x = {}')).toThrow(/No entry script/)
  })

  test('measures gzip size, so repeated text is small', () => {
    const text = Buffer.from('a'.repeat(10_000))

    expect(gzipBytes(text)).toBeLessThan(100)
  })

  test('the budget is a sane number of bytes', () => {
    expect(BUDGET_BYTES).toBeGreaterThan(100_000)
  })
})
