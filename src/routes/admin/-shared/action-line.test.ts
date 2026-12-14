import { describe, expect, test } from 'vitest'
import { FAILURE_WORDS } from './failure'
import {
  RELOAD_FAILED,
  failureLine,
  isSuccess,
  lineOfAnswer,
  settleAction,
} from './action-line'

const online = { isOnline: true }

describe('lineOfAnswer', () => {
  test('a done answer is a success line with its message', () => {
    expect(lineOfAnswer({ ok: true, message: 'Saved.' })).toEqual({
      tone: 'success',
      text: 'Saved.',
    })
  })

  test('a done answer keeps the link with its ready messages', () => {
    const link = {
      url: 'https://example.test/s/x',
      messages: { en: 'Hello', bg: 'Здравейте' },
    } as never
    expect(lineOfAnswer({ ok: true, message: 'Made.', link })).toEqual({
      tone: 'success',
      text: 'Made.',
      link,
    })
  })

  test('a refusal is a danger line and keeps the refused fields', () => {
    const fieldErrors = [{ field: 'egn', message: 'Check the number.' }]
    expect(
      lineOfAnswer({ ok: false, message: 'Not saved.', fieldErrors }),
    ).toEqual({ tone: 'danger', text: 'Not saved.', fieldErrors })
    expect(lineOfAnswer({ ok: false, message: 'Not saved.' })).toEqual({
      tone: 'danger',
      text: 'Not saved.',
    })
  })

  test('a line the page worded itself passes through untouched', () => {
    const line = { tone: 'success', text: 'Resolved.' } as const
    expect(lineOfAnswer(line)).toBe(line)
  })
})

describe('failureLine', () => {
  test('an ended session says so and offers sign-in', () => {
    expect(failureLine({ status: 401 }, online)).toEqual({
      tone: 'danger',
      text: FAILURE_WORDS.session,
      signIn: true,
    })
  })

  test('no network and a failing server each get their own words', () => {
    expect(failureLine(new TypeError('Failed to fetch'), online)).toEqual({
      tone: 'danger',
      text: FAILURE_WORDS.offline,
    })
    expect(failureLine(new Error('boom'), online)).toEqual({
      tone: 'danger',
      text: FAILURE_WORDS.server,
    })
  })

  test('the raw error text is never shown', () => {
    expect(
      failureLine(new Error('password authentication failed'), online).text,
    ).not.toContain('password')
  })
})

describe('isSuccess', () => {
  test('only a success line reloads the page', () => {
    expect(isSuccess({ tone: 'success', text: 'ok' })).toBe(true)
    expect(isSuccess({ tone: 'danger', text: 'no' })).toBe(false)
  })
})

describe('settleAction', () => {
  test('an action that worked reloads the page before it settles', async () => {
    const steps: Array<string> = []
    const line = await settleAction(
      async () => {
        steps.push('call')
        return { ok: true, message: 'Saved.' }
      },
      async () => {
        steps.push('reload')
      },
    )
    steps.push('settled')
    expect(steps).toEqual(['call', 'reload', 'settled'])
    expect(line).toEqual({ tone: 'success', text: 'Saved.' })
  })

  test('a refusal or a throw does not reload', async () => {
    let reloads = 0
    const reload = async () => {
      reloads += 1
    }
    expect(
      await settleAction(async () => ({ ok: false, message: 'No.' }), reload),
    ).toEqual({ tone: 'danger', text: 'No.' })
    const thrown = await settleAction(async () => {
      throw new Error('boom')
    }, reload)
    expect(thrown.tone).toBe('danger')
    expect(reloads).toBe(0)
  })

  test('without a reload the line is the answer', async () => {
    expect(
      await settleAction(async () => ({ ok: true, message: 'Done.' }), null),
    ).toEqual({ tone: 'success', text: 'Done.' })
  })

  test('a reload that fails keeps what was done and says the page is behind', async () => {
    const line = await settleAction(
      async () => ({ ok: true, message: 'Saved.' }),
      async () => {
        throw new Error('reload failed')
      },
    )
    expect(line).toEqual({ tone: 'danger', text: `Saved. ${RELOAD_FAILED}` })
  })
})
