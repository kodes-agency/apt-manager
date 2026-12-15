// Replayed exchanges only. No account credentials or calls to real guests.
import { describe, expect, test } from 'vitest'
import {
  bookingsPage,
  confirmedA10,
} from '../../../test/fixtures/beds24/bookings'
import { createdReply } from '../../../test/fixtures/beds24/info-items'
import { PROPERTY_BRAND } from '#/shared/brand'
import { URL_TEXT, json, setup } from './booking-source.test-support'
import { SHORT_CALL_BUDGET } from './booking-source'

const { id: bookingId, roomId, propertyId, arrival, departure } = confirmedA10
const chat = {
  propertyId,
  roomId,
  arrival,
  departure,
  channel: 'airbnb',
} as const
const input = { bookingId, infoItemId: null, url: URL_TEXT, chat }
const booking = (over: Record<string, unknown> = {}) =>
  json(200, bookingsPage([{ ...confirmedA10, infoItems: [], ...over }]))
const item = { id: 5600, code: 'GUESTLINK', text: URL_TEXT }
const existing = () => booking({ infoItems: [item] })
const host = {
  source: 'host',
  bookingId,
  propertyId,
  message: 'Hello! ' + URL_TEXT,
}
const history = (data: unknown[] = [], more = false) =>
  json(200, { success: true, pages: { nextPageExists: more }, data })
const created = () => json(200, createdReply(item.id, URL_TEXT))
const accepted = () => json(201, [{ success: true }])

describe('guest link sent in the booking chat', () => {
  test.each(['new', 'confirmed'])(
    'one bilingual message on a %s booking after the item is saved',
    async (status) => {
      const { source, calls } = setup({
        get: [booking({ status }), history(), existing()],
        post: [created(), accepted()],
      })
      expect(await source.writeGuestLink(input)).toEqual({
        ok: true,
        value: { infoItemId: item.id },
      })
      const get = calls('get').at(1)?.url
      expect(get?.pathname).toBe('/api/v2/bookings/messages')
      expect(get?.searchParams.get('source')).toBe('host')
      expect(get?.searchParams.get('bookingId')).toBe(String(bookingId))
      expect(calls('post').map((call) => call.url.pathname)).toEqual([
        '/api/v2/bookings',
        '/api/v2/bookings/messages',
      ])
      const body = JSON.parse(String(calls('post')[1]?.init?.body)) as {
        bookingId: number
        message: string
      }[]
      expect(body).toHaveLength(1)
      expect(body[0].bookingId).toBe(bookingId)
      const { message } = body[0]
      expect(message).toContain(`Благодаря ви, че избрахте ${PROPERTY_BRAND}`)
      expect(message).toContain(`Thanks for choosing ${PROPERTY_BRAND}`)
      expect(message).toContain('По закон в България')
      expect(message).toContain(
        'Bulgarian law requires us to register each guest',
      )
      expect(message).toContain(
        'Ако предпочитате друг начин, просто ми пишете тук.',
      )
      expect(message).toContain(
        'If you’d prefer to register another way, just message me here.',
      )
      expect(message).toContain('Насреща съм за всякакви въпроси')
      expect(message).toContain('I’m happy to help with any questions')
      expect(message.split(URL_TEXT)).toHaveLength(2)
      expect(message.endsWith('\n\n' + URL_TEXT)).toBe(true)
      expect(message).not.toContain(confirmedA10.firstName)
    },
  )
  test.each([
    { status: 'cancelled' },
    { status: 'request' },
    { status: 'inquiry' },
    { subStatus: 'noShow' },
    { roomId: roomId + 1 },
    { propertyId: propertyId + 1 },
    { arrival: '2027-01-11' },
    { apiSourceId: 19 },
    { allowAutoAction: 'disable' },
    { allowAutoAction: 'unrecognised' },
    { apiSourceId: 10 },
    { infoItems: [{ code: 'GUESTLINK', text: URL_TEXT }] },
    { infoItems: confirmedA10.infoItems },
  ])(
    'stops when the live booking does not match or delivery is disabled (%#)',
    async (change) => {
      const { source, calls } = setup({
        get: [booking(change), history()],
        post: [created(), accepted()],
      })
      expect((await source.writeGuestLink(input)).ok).toBe(false)
      expect(calls('post')).toHaveLength(0)
    },
  )
  test('two link items need review even if chat contains the newest one', async () => {
    const { source, calls } = setup({
      get: [
        booking({ infoItems: [item, { ...item, id: item.id + 1 }] }),
        history([host]),
      ],
    })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect(calls('post')).toHaveLength(0)
  })
  test('a Vrbo calendar import has no booking chat', async () => {
    const { source, calls } = setup({
      get: [booking({ apiSourceId: 40 }), history()],
      post: [created()],
    })
    expect(
      (
        await source.writeGuestLink({
          ...input,
          chat: { ...chat, channel: 'vrbo' },
        })
      ).ok,
    ).toBe(false)
    expect(calls('post')).toHaveLength(0)
  })
  test('a missing item id may be recovered only for the exact URL just saved', async () => {
    const { source, calls } = setup({
      get: [booking(), history(), existing(), existing()],
      post: [accepted(), accepted()],
    })
    expect(await source.writeGuestLink(input)).toEqual({
      ok: true,
      value: { infoItemId: item.id },
    })
    expect(calls('post').map((call) => call.url.pathname)).toEqual([
      '/api/v2/bookings',
      '/api/v2/bookings/messages',
    ])
  })
  test('a lost create reply cannot overwrite a different link seen on read-back', async () => {
    const { source, calls } = setup({
      get: [
        booking(),
        history(),
        booking({ infoItems: confirmedA10.infoItems }),
      ],
      post: [new Error('lost reply'), accepted()],
    })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect(calls('post')).toHaveLength(1)
  })
  test('a refused chat message is reported and an unconfirmed send is never blindly repeated', async () => {
    const { source, calls } = setup({
      get: [booking(), history(), existing(), existing(), history()],
      post: [created(), json(200, [{ success: false }])],
    })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect(calls('post')).toHaveLength(2)
  })
  test('a cancellation while the item is being written stops the chat send', async () => {
    const { source, calls } = setup({
      get: [
        booking(),
        history(),
        booking({ status: 'cancelled', infoItems: [item] }),
      ],
      post: [created(), accepted()],
    })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect(calls('post')).toHaveLength(1)
  })
  test('an uncertain send can be reconciled without a second message', async () => {
    const { source, calls } = setup({
      get: [booking(), history(), existing(), existing(), history([host])],
      post: [created(), new Error('lost reply')],
    })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect((await source.writeGuestLink(input)).ok).toBe(true)
    expect(calls('post')).toHaveLength(2)
  })
  test('a change in wording does not resend a link already in the chat', async () => {
    const { source, calls } = setup({ get: [existing(), history([host])] })
    expect(await source.writeGuestLink(input)).toEqual({
      ok: true,
      value: { infoItemId: item.id },
    })
    expect(calls('post')).toHaveLength(0)
  })
  test('an existing item without evidence in chat stays unconfirmed instead of reposting', async () => {
    const { source, calls } = setup({ get: [existing(), history()] })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect(calls('post')).toHaveLength(0)
  })
  test('a manually sent link still gets stored without sending it twice', async () => {
    const { source, calls } = setup({
      get: [booking(), history([host])],
      post: [created()],
    })
    expect((await source.writeGuestLink(input)).ok).toBe(true)
    expect(calls('post').map((call) => call.url.pathname)).toEqual([
      '/api/v2/bookings',
    ])
  })
  test.each([
    () => history([{ ...host, bookingId: bookingId + 1 }]),
    () => history([{ ...host, source: 'guest' }]),
    () => history([{ ...host, propertyId: propertyId + 1 }]),
    () => history([{ ...host, message: URL_TEXT.replaceAll('B', 'C') }]),
    () => history([], true),
    () => json(200, { success: false, data: [] }),
    () => json(200, {}),
    () => json(500, {}),
  ])(
    'never posts on ambiguous or incomplete chat history (%#)',
    async (reply) => {
      const { source, calls } = setup(
        { get: [booking(), reply()], post: [created(), accepted()] },
        { http: SHORT_CALL_BUDGET },
      )
      expect((await source.writeGuestLink(input)).ok).toBe(false)
      expect(calls('post')).toHaveLength(0)
    },
  )
  test('does not send if the item write was refused', async () => {
    const { source, calls } = setup({
      get: [booking(), history()],
      post: [json(200, [{ success: false }])],
    })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect(calls('post')).toHaveLength(1)
  })
  test('honours the adapter write switch', async () => {
    const { source, fetchImpl } = setup({}, { writesEnabled: false })
    expect((await source.writeGuestLink(input)).ok).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
