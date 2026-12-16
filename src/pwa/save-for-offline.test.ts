import { getEventListeners } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { saveForOffline } from './save-for-offline'

// Only the worker's reply timing is under test here. The browser suite opens
// the saved copies with the network disconnected.
function phone() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const serviceWorker = new EventTarget()
  const register = vi.fn(async () => ({ active }))
  let id = ''
  const active = {
    postMessage: (request: { id: string }) => {
      id = request.id
    },
  }
  vi.stubGlobal('navigator', {
    serviceWorker: Object.assign(serviceWorker, {
      register,
      ready: Promise.resolve({ active }),
    }),
    storage: { persist: async () => true },
  })
  vi.stubGlobal('window', { caches: {} })
  vi.stubGlobal('document', { querySelector: () => null })
  const updates: string[] = []
  const result = saveForOffline({ onPageSaved: () => updates.push('page') })
  const reply = (fields: Record<string, unknown>) => {
    const data = { type: 'save-page-result', id, saved: true, ...fields }
    serviceWorker.dispatchEvent(new MessageEvent('message', { data }))
  }
  return {
    result,
    updates,
    reply,
    register,
    listening: () => getEventListeners(serviceWorker, 'message').length,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('a guest worker update also refreshes the imported photo helper', async () => {
  const device = phone()
  await vi.advanceTimersByTimeAsync(0)
  expect(device.register).toHaveBeenCalledWith('/sw.js', {
    scope: '/',
    updateViaCache: 'none',
  })
  device.reply({})
  expect(await device.result).toBe('saved')
})

test('a slow stay save can finish after the normal page timeout', async () => {
  const device = phone()
  await vi.advanceTimersByTimeAsync(0)
  device.reply({ pending: true, id: 'an earlier save' })
  device.reply({ pending: true, type: 'save-stay-result' })
  expect(device.updates).toEqual([])
  device.reply({ pending: true })
  expect(device.updates).toEqual(['page'])
  await vi.advanceTimersByTimeAsync(30_000)
  device.reply({ stay: true })
  expect(await device.result).toBe('stay-saved')
  expect(device.listening()).toBe(0)
})

test('an interrupted stay save keeps the page confirmation and stops listening', async () => {
  const device = phone()
  await vi.advanceTimersByTimeAsync(0)
  device.reply({ pending: true })
  await vi.runAllTimersAsync()
  expect(await device.result).toBe('saved')
  expect(device.listening()).toBe(0)
})

test('a worker that never answers cannot confirm an offline copy', async () => {
  const device = phone()
  await vi.runAllTimersAsync()
  expect(await device.result).toBe('failed')
  expect(device.listening()).toBe(0)
})

test('an incomplete saved page never signals a successful save', async () => {
  vi.stubGlobal('document', {
    querySelector: (q: string) => (q.includes('saved-copy') ? {} : null),
  })
  expect(await saveForOffline()).toBe('failed')
  vi.stubGlobal('document', {
    querySelector: (q: string) => (q === 'meta[name="saved-copy"]' ? {} : null),
  })
  expect(await saveForOffline()).toBe('offline-copy')
})
