import { describe, expect, test } from 'vitest'
import { SCAN_LIMITS, fewerInvalid, runStages, withinBudget } from './scan-loop'
import type { Reading, ScanIo } from './scan-loop'

interface NamedReading extends Reading {
  readonly name: string
}
interface Plan {
  readonly name: string
  readonly result: NamedReading | null
  readonly ms?: number
}
interface Attempt {
  readonly strategy: string
}

const reading = (
  name: string,
  invalidFields: readonly string[] = [],
): NamedReading => ({ name, valid: invalidFields.length === 0, invalidFields })

/**
 * Fake OCR: each plan has a name, a result and how long it takes. The fake clock advances by `ms` per pass; every
 * built stage and every pass is recorded so tests can see what the loop skipped.
 */
function harness(): {
  log: { built: string[]; ran: string[] }
  stage: (name: string, plans: readonly Plan[]) => () => readonly Plan[]
  io: ScanIo<Plan, Attempt, NamedReading>
} {
  const log = { built: [] as string[], ran: [] as string[] }
  let clock = 0
  const stage = (name: string, plans: readonly Plan[]) => () => {
    log.built.push(name)
    return plans
  }
  const run = async (plan: Plan) => {
    log.ran.push(plan.name)
    clock += plan.ms ?? 100
    return { result: plan.result, attempt: { strategy: plan.name } }
  }
  return { log, stage, io: { run, now: () => clock } }
}

const miss = (name: string, ms?: number): Plan => ({ name, result: null, ms })

describe('budget', () => {
  test('withinBudget allows passes until either the pass count or the time limit is reached', () => {
    const limits = { maxPasses: 3, maxMs: 1000 }
    expect(withinBudget({ passes: 0, elapsedMs: 0 }, limits)).toBe(true)
    expect(withinBudget({ passes: 2, elapsedMs: 999 }, limits)).toBe(true)
    expect(withinBudget({ passes: 3, elapsedMs: 0 }, limits)).toBe(false)
    expect(withinBudget({ passes: 0, elapsedMs: 1000 }, limits)).toBe(false)
  })

  test('default scan limits are 12 passes and 9 s, and cannot be changed at runtime', () => {
    expect(SCAN_LIMITS).toEqual({ maxPasses: 12, maxMs: 9000 })
    expect(Object.isFrozen(SCAN_LIMITS)).toBe(true)
    expect(withinBudget({ passes: 11, elapsedMs: 8999 })).toBe(true)
    expect(withinBudget({ passes: 12, elapsedMs: 0 })).toBe(false)
  })
})

describe('fewerInvalid', () => {
  test('keeps the reading with fewer failed check digits and the earlier one on a tie', () => {
    const one = reading('one', ['birthDate'])
    const two = reading('two', ['birthDate', 'expirationDate'])
    const otherOne = reading('other one', ['documentNumber'])
    expect(fewerInvalid(one, two)).toBe(one)
    expect(fewerInvalid(two, one)).toBe(one)
    expect(fewerInvalid(otherOne, one)).toBe(one)
    expect(fewerInvalid(null, one)).toBe(one)
    expect(fewerInvalid(one, null)).toBe(one)
    expect(fewerInvalid(null, null)).toBeNull()
  })
})

describe('runStages', () => {
  test('stops at the first valid reading and never builds later stages', async () => {
    const { log, stage, io } = harness()
    const valid = reading('valid')
    const result = await runStages(
      [
        stage('located', [
          miss('band 1'),
          { name: 'band 2', result: valid },
          miss('band 3'),
        ]),
        stage('fine', [miss('small band 1')]),
      ],
      io,
    )
    expect(result.best).toBe(valid)
    expect(result.attempts).toEqual([
      { strategy: 'band 1' },
      { strategy: 'band 2' },
    ])
    expect(log.built).toEqual(['located'])
  })

  test('returns the reading with the fewest failed check digits when none is valid', async () => {
    const { stage, io } = harness()
    const close = reading('close', ['birthDate'])
    const result = await runStages(
      [
        stage('located', [
          { name: 'band 1', result: reading('far', ['birthDate', 'sex']) },
          { name: 'band 2', result: close },
        ]),
        stage('fallback', [
          miss('full photo'),
          { name: 'bottom', result: reading('tie', ['sex']) },
        ]),
      ],
      io,
    )
    expect(result.best).toBe(close)
    expect(result.attempts).toHaveLength(4)
  })

  test('starts no pass beyond the pass limit, across stages', async () => {
    const { log, stage, io } = harness()
    const plans = (prefix: string): Plan[] =>
      Array.from({ length: 4 }, (_, i) => miss(`${prefix} ${i + 1}`))
    const result = await runStages(
      [stage('a', plans('a')), stage('b', plans('b')), stage('c', plans('c'))],
      { ...io, limits: { maxPasses: 6, maxMs: 1e9 } },
    )
    expect(result.best).toBeNull()
    expect(log.ran).toEqual(['a 1', 'a 2', 'a 3', 'a 4', 'b 1', 'b 2'])
    expect(log.built).toEqual(['a', 'b'])
  })

  test('starts no pass and builds no stage once the time limit has passed', async () => {
    const { log, stage, io } = harness()
    const result = await runStages(
      [
        stage('slow', [
          miss('slow 1', 600),
          miss('slow 2', 600),
          miss('slow 3', 600),
        ]),
        stage('never', [miss('never 1')]),
      ],
      { ...io, limits: { maxPasses: 100, maxMs: 1000 } },
    )
    expect(log.ran).toEqual(['slow 1', 'slow 2'])
    expect(log.built).toEqual(['slow'])
    expect(result.attempts).toHaveLength(2)
  })

  test('skips empty stages and returns nothing read when no stage has plans', async () => {
    const { log, stage, io } = harness()
    const result = await runStages(
      [stage('none found', []), stage('still none', [])],
      io,
    )
    expect(result).toEqual({ best: null, attempts: [] })
    expect(log.built).toEqual(['none found', 'still none'])
  })
})

test('cancellation stops further OCR passes', async () => {
  const { stage, log, io } = harness()
  await runStages([stage('one', [miss('a'), miss('b')])], {
    ...io,
    current: () => log.ran.length === 0,
  })
  expect(log.ran).toEqual(['a'])
})
