// A few Playwright-style matchers for Vitest (the e2e tests use Playwright's browser API, not its test runner):
// `await expect(locator).toBeVisible()` waits up to a timeout for the condition, so there is no fixed sleep.
// Import this file once in a test file to register them.
import type { Locator } from 'playwright'
import { expect } from 'vitest'

const TIMEOUT_MS = 10_000

declare module 'vitest' {
  // The type parameters must repeat Vitest's own declaration.
  // eslint-disable-next-line @typescript-eslint/naming-convention
  interface Assertion<R extends void | Promise<void> = void, T = unknown> {
    toBeVisible: T extends Locator
      ? (options?: { readonly timeout?: number }) => Promise<void>
      : never
    toBeFocused: T extends Locator ? () => Promise<void> : never
    toHaveAttribute: T extends Locator
      ? (name: string, value: string) => Promise<void>
      : never
  }
}

async function poll(
  check: () => Promise<boolean>,
  timeoutMs = TIMEOUT_MS,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return true
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

expect.extend({
  async toBeVisible(received: Locator, options?: { timeout?: number }) {
    const pass = await poll(
      () => received.first().isVisible(),
      options?.timeout,
    )
    return {
      pass,
      message: () => `expected ${String(received)} to be visible`,
    }
  },
  async toBeFocused(received: Locator) {
    const pass = await poll(() =>
      received.evaluate((element) => element === document.activeElement),
    )
    return {
      pass,
      message: () => `expected ${String(received)} to have focus`,
    }
  },
  async toHaveAttribute(received: Locator, name: string, value: string) {
    const pass = await poll(
      async () => (await received.first().getAttribute(name)) === value,
    )
    return {
      pass,
      message: () => `expected ${String(received)} to have ${name}="${value}"`,
    }
  },
})
