// A recording (test/fixtures/<vendor>/recorded/<name>.json) replaces the handwritten stand-in of the same name. These
// checks catch a recording that nothing would ever replay (a misspelt file name) or that cannot be read, so a refresh
// by `pnpm record:<vendor>` fails here rather than silently leaving the stand-in in use.
import { existsSync, readdirSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { beds24Exchanges } from '../fixtures/beds24/exchanges'
import { resendExchanges } from '../fixtures/resend/exchanges'
import { switchBotExchanges } from '../fixtures/switchbot/exchanges'
import { telegramExchanges } from '../fixtures/telegram/exchanges'
import { recordedDir } from '../support/exchange'
import type { ExchangeLibrary } from '../support/exchange'

function recordingChecks<TName extends string>(
  vendor: string,
  library: ExchangeLibrary<TName>,
): void {
  describe(`${vendor} recordings`, () => {
    const dir = recordedDir(vendor)
    const files = existsSync(dir)
      ? readdirSync(dir).filter((f) => f.endsWith('.json'))
      : []

    test('every recorded file has the name of an exchange the suites use', () => {
      const names = files.map((f) => f.replace(/\.json$/, ''))

      expect(
        names.filter((n) => !(library.names as readonly string[]).includes(n)),
      ).toEqual([])
    })

    test('every exchange can be read, recorded or handwritten', () => {
      for (const name of library.names) {
        const exchange = library.get(name)
        expect(exchange.request.method).toMatch(/^(GET|POST)$/)
        expect(exchange.response.status).toBeGreaterThanOrEqual(200)
      }
    })

    test('a recording says when it was made', () => {
      for (const name of library.names) {
        const { meta } = library.get(name)
        expect(meta.source === 'recorded').toBe(meta.recordedAt !== null)
      }
    })
  })
}

recordingChecks('beds24', beds24Exchanges)
recordingChecks('resend', resendExchanges)
recordingChecks('switchbot', switchBotExchanges)
recordingChecks('telegram', telegramExchanges)
