import { describe, expect, test } from 'vitest'
import {
  NAME_VOTES,
  addReading,
  nameDecision,
  sameDocument,
} from './name-votes'
import type { NameReading } from './name-votes'

const reading = (
  lastName: string,
  firstName: string,
  documentNumber = 'AB1234567',
): NameReading =>
  Object.freeze({
    format: 'TD1',
    documentNumber,
    fields: Object.freeze({
      lastName,
      firstName,
      birthDate: '900115',
      expirationDate: '340520',
    }),
  })

const RIGHT = reading('PETROV', 'STOYAN HRISTOV')
const MISREAD = reading('PETROV', 'STOWAN HRISTOV')

describe('nameDecision', () => {
  test('one reading whose check digits passed waits for a second frame: no check digit covers the name', () => {
    expect(nameDecision([RIGHT], 300)).toBeNull()
  })
  test('two frames that read the same name are captured as agreed, with the latest reading', () => {
    const latest = reading('PETROV', 'STOYAN HRISTOV')
    const decision = nameDecision([RIGHT, latest], 600)
    expect(decision).toEqual({ reading: latest, agreed: true, frames: 2 })
    expect(decision?.reading).toBe(latest)
  })
  test('a name misread in one frame is outvoted once two other frames agree', () => {
    expect(nameDecision([MISREAD, RIGHT], 600)).toBeNull()
    expect(nameDecision([MISREAD, RIGHT, RIGHT], 900)).toEqual({
      reading: RIGHT,
      agreed: true,
      frames: 3,
    })
  })
  test('without agreement in maxReadings frames, the most-read name is taken (the latest on a tie), not agreed', () => {
    const others = [
      reading('PETROV', 'STOYAN HRISTOV'),
      reading('PETROV', 'STOWAN HRISTOV'),
      reading('PETRO', 'STOYAN HRISTOV'),
      reading('IPETROV', 'STOYAN HRISTOV'),
    ]
    expect(nameDecision(others, 1500)).toEqual({
      reading: others[3],
      agreed: false,
      frames: NAME_VOTES.maxReadings,
    })
    const strict = { ...NAME_VOTES, agreeing: 3 }
    const twoOfFour = [
      RIGHT,
      RIGHT,
      MISREAD,
      reading('PETRO', 'STOYAN HRISTOV'),
    ]
    expect(nameDecision(twoOfFour, 1500, strict)).toEqual({
      reading: RIGHT,
      agreed: false,
      frames: 4,
    })
  })
  test('once maxMs has passed since the first reading, what was read is captured, not agreed', () => {
    expect(nameDecision([RIGHT], NAME_VOTES.maxMs - 1)).toBeNull()
    expect(nameDecision([RIGHT], NAME_VOTES.maxMs)).toEqual({
      reading: RIGHT,
      agreed: false,
      frames: 1,
    })
    expect(nameDecision([], NAME_VOTES.maxMs)).toBeNull()
  })
})

describe('addReading', () => {
  test('keeps the readings of one document and starts again on another one', () => {
    const first = addReading([], RIGHT)
    expect(first).toEqual([RIGHT])
    expect(Object.isFrozen(first)).toBe(true)
    const two = addReading(first, MISREAD)
    expect(two).toEqual([RIGHT, MISREAD])
    expect(first).toEqual([RIGHT])
    const other = reading('PETROV', 'STOYAN HRISTOV', 'XY7654321')
    expect(addReading(two, other)).toEqual([other])
  })
})

describe('sameDocument', () => {
  test('compares the fields a check digit covers, never the name', () => {
    expect(sameDocument(RIGHT, MISREAD)).toBe(true)
    expect(
      sameDocument(RIGHT, reading('PETROV', 'STOYAN HRISTOV', 'XY7654321')),
    ).toBe(false)
    expect(
      sameDocument(RIGHT, {
        ...RIGHT,
        fields: { ...RIGHT.fields, expirationDate: '340521' },
      }),
    ).toBe(false)
  })
  test('also compares the codes the date of issue is worked out by, which no check digit covers', () => {
    const coded = (changes: Record<string, string>): NameReading => ({
      ...RIGHT,
      fields: {
        ...RIGHT.fields,
        documentCode: 'ID',
        issuingState: 'BGR',
        nationality: 'BGR',
        ...changes,
      },
    })
    expect(sameDocument(coded({}), coded({}))).toBe(true)
    expect(sameDocument(coded({}), coded({ documentCode: 'IR' }))).toBe(false)
    expect(sameDocument(coded({}), coded({ issuingState: 'BGD' }))).toBe(false)
    expect(sameDocument(coded({}), coded({ nationality: 'BGD' }))).toBe(false)
  })
})
