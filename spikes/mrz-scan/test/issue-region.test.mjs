import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ABOVE_MRZ, ISSUE_PASSES, WHOLE_PHOTO_PASSES, cropKeyOf, ocrCharHeight, regionAboveMrz } from '../src/issue-region.js'

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`)
const band = (overrides = {}) => ({ cx: 500, cy: 800, angle: 0, length: 900, height: 120, charHeight: 30, ...overrides })

test('regionAboveMrz puts a level TD1 card region right above the code lines', () => {
  const region = regionAboveMrz(band(), { format: 'TD1' })
  const height = ABOVE_MRZ.TD1 * 900
  close(region.cx, 500, 'cx')
  close(region.cy, 800 - 60 - height / 2, 'cy')
  close(region.height, height, 'height')
  close(region.length, 900 * ABOVE_MRZ.lengthFactor, 'length')
  assert.equal(region.angle, 0)
  assert.equal(region.charHeight, 30)
})

test('regionAboveMrz gives passports (TD3) and TD2 documents a taller region than ID cards', () => {
  const td1 = regionAboveMrz(band(), { format: 'TD1' })
  const td3 = regionAboveMrz(band(), { format: 'TD3' })
  const td2 = regionAboveMrz(band(), { format: 'TD2' })
  assert.ok(td3.height > td1.height)
  assert.ok(td2.height > td1.height)
})

test('regionAboveMrz follows the band angle: "above" is perpendicular to the code lines', () => {
  const angle = Math.PI / 6
  const region = regionAboveMrz(band({ angle }), { format: 'TD1' })
  const offset = 60 + region.height / 2
  close(region.cx, 500 + offset * Math.sin(angle), 'cx')
  close(region.cy, 800 - offset * Math.cos(angle), 'cy')
  assert.equal(region.angle, angle)
})

test('regionAboveMrz flips to the other side when the band is read upside down', () => {
  const region = regionAboveMrz(band(), { format: 'TD1', rotate180: true })
  close(region.cx, 500, 'cx')
  close(region.cy, 800 + 60 + region.height / 2, 'cy')
})

test('ocrCharHeight scales code characters to the target height but caps the crop width', () => {
  const small = regionAboveMrz(band({ length: 600, charHeight: 20 }), { format: 'TD1' })
  assert.equal(ocrCharHeight(small, 32), 32)
  const huge = regionAboveMrz(band({ length: 3000, charHeight: 20 }), { format: 'TD3' })
  const width = (huge.length * ocrCharHeight(huge, 40)) / 20
  close(width, ABOVE_MRZ.maxWidth, 'capped crop width')
})

test('ISSUE_PASSES lists frozen OCR passes, cheapest and most reliable first', () => {
  assert.ok(Object.isFrozen(ISSUE_PASSES))
  assert.ok(ISSUE_PASSES.length >= 2)
  for (const pass of ISSUE_PASSES) {
    assert.ok(Object.isFrozen(pass))
    assert.ok(pass.charHeight > 0)
    assert.ok(['SPARSE_TEXT', 'SINGLE_BLOCK', 'AUTO'].includes(pass.pageMode))
  }
  assert.equal(ISSUE_PASSES[0].pageMode, 'SPARSE_TEXT')
})

test('ISSUE_PASSES: sparse text at four scales, smallest first, then one pass with another page mode', () => {
  // Chosen for two-pass agreement on the own specimens, degraded variants and synthetic documents (not the
  // held-out photos): see the 2026-11-22 review notes.
  assert.deepEqual(ISSUE_PASSES.map(({ charHeight, pageMode }) => `${pageMode} ${charHeight}`), [
    'SPARSE_TEXT 20', 'SPARSE_TEXT 32', 'SPARSE_TEXT 26', 'SPARSE_TEXT 40', 'AUTO 26',
  ])
})

test('regionAboveMrz returns frozen values and leaves the band untouched', () => {
  const input = Object.freeze(band())
  const result = regionAboveMrz(input, { format: 'TD3' })
  assert.ok(Object.isFrozen(result))
  assert.deepEqual(input, band())
  assert.ok(Object.isFrozen(ABOVE_MRZ))
})

test('WHOLE_PHOTO_PASSES gives a photo without a located band one pass per page mode over the one crop', () => {
  const modes = WHOLE_PHOTO_PASSES.map((pass) => pass.pageMode)
  assert.ok(WHOLE_PHOTO_PASSES.length >= 2)
  assert.equal(new Set(modes).size, modes.length)
  assert.deepEqual(modes, ['SPARSE_TEXT', 'SINGLE_BLOCK', 'AUTO'])
  assert.ok(Object.isFrozen(WHOLE_PHOTO_PASSES))
  assert.ok(WHOLE_PHOTO_PASSES.every((pass) => Object.isFrozen(pass)))
})

test('cropKeyOf tells passes over the same pixels apart from passes over another crop', () => {
  const region = regionAboveMrz(band({ length: 600, charHeight: 20 }), { format: 'TD1' })
  const keys = ISSUE_PASSES.map((pass) => cropKeyOf(region, pass))
  // pass 3 (sparse text) and pass 5 (auto) read the same 26-pixel crop; the others are distinct scales
  assert.equal(keys[2], keys[4])
  assert.equal(new Set(keys).size, 4)
})

test('cropKeyOf gives two scales capped to the same crop width the same key', () => {
  const huge = regionAboveMrz(band({ length: 3000, charHeight: 20 }), { format: 'TD3' })
  assert.equal(cropKeyOf(huge, { charHeight: 32, pageMode: 'SPARSE_TEXT' }), cropKeyOf(huge, { charHeight: 40, pageMode: 'SPARSE_TEXT' }))
})

test('cropKeyOf gives every whole-photo pass (no located band) the same key', () => {
  const keys = WHOLE_PHOTO_PASSES.map((pass) => cropKeyOf(null, pass))
  assert.equal(new Set(keys).size, 1)
})
