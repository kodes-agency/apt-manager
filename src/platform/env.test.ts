import { describe, expect, test } from 'vitest'
import { parseEnv } from './env'

const VALID = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  BEDS24_WEBHOOK_SECRET: 'f'.repeat(64),
  BETTER_AUTH_SECRET: 'a'.repeat(64),
  BETTER_AUTH_URL: 'https://admin.example.com',
}

describe('parseEnv', () => {
  test('returns the typed, frozen settings', () => {
    const env = parseEnv(VALID)
    expect(env).toEqual(VALID)
    expect(Object.isFrozen(env)).toBe(true)
  })

  test('names every missing or invalid variable without echoing values', () => {
    expect(() => parseEnv({})).toThrow(
      /DATABASE_URL.*BEDS24_WEBHOOK_SECRET.*BETTER_AUTH_SECRET.*BETTER_AUTH_URL/s,
    )
    const short = { ...VALID, BEDS24_WEBHOOK_SECRET: 'short-secret' }
    expect(() => parseEnv(short)).toThrow(/BEDS24_WEBHOOK_SECRET/)
    expect(() => parseEnv(short)).not.toThrow(/short-secret/)
  })

  test('refuses a short auth secret', () => {
    const short = { ...VALID, BETTER_AUTH_SECRET: 'x'.repeat(31) }
    expect(() => parseEnv(short)).toThrow(/BETTER_AUTH_SECRET: invalid/)
  })

  test('takes the auth URL as a bare origin', () => {
    for (const bad of [
      'not a url',
      'ftp://admin.example.com',
      'https://admin.example.com/admin',
      'https://admin.example.com/',
    ]) {
      expect(() => parseEnv({ ...VALID, BETTER_AUTH_URL: bad })).toThrow(
        /BETTER_AUTH_URL: invalid/,
      )
    }
    expect(
      parseEnv({ ...VALID, BETTER_AUTH_URL: 'http://localhost:3000' })
        .BETTER_AUTH_URL,
    ).toBe('http://localhost:3000')
  })

  test('refuses a database address on the internet without TLS', () => {
    for (const url of [
      'postgres://u:p@shuttle.proxy.rlwy.net:12345/railway',
      'postgres://u:p@db.example.com:5432/db?sslmode=disable',
      'postgres://u:p@db.example.com:5432/db?sslmode=prefer',
    ]) {
      expect(() => parseEnv({ ...VALID, DATABASE_URL: url })).toThrow(
        /DATABASE_URL: invalid/,
      )
    }
  })

  test('accepts local and Railway-private addresses, or TLS elsewhere', () => {
    for (const url of [
      'postgres://u:p@localhost:5432/db',
      'postgres://u:p@127.0.0.1:5432/db',
      'postgres://u:p@postgres.railway.internal:5432/railway',
      'postgres://u:p@shuttle.proxy.rlwy.net:12345/railway?sslmode=no-verify',
      'postgres://u:p@db.example.com:5432/db?sslmode=verify-full',
    ]) {
      expect(parseEnv({ ...VALID, DATABASE_URL: url }).DATABASE_URL).toBe(url)
    }
  })
})
