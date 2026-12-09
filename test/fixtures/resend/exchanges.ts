// The Resend exchanges the notifier contract replays, written by hand from the Resend API docs (POST /emails).
// Replaced by recordings once `pnpm record:resend` has run with the staging key (see test/support/exchange.ts).
import { exchangeLibrary } from '../../support/exchange'
import type { HandwrittenExchange } from '../../support/exchange'

const reply = (status: number, body: unknown) => ({ status, body })
const REQUEST = { method: 'POST', path: '/emails' }

const handwritten = {
  'send-email': {
    request: {
      ...REQUEST,
      body: {
        from: '<redacted>',
        to: ['<redacted>'],
        subject: 'Title',
        text: 'Body',
      },
    },
    response: reply(200, { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }),
  },
  'http-401': {
    request: REQUEST,
    response: reply(401, {
      name: 'missing_api_key',
      message: 'Missing API key',
      statusCode: 401,
    }),
  },
  'http-422': {
    request: REQUEST,
    response: reply(422, {
      name: 'validation_error',
      message: 'Invalid `to` field',
      statusCode: 422,
    }),
  },
  'http-429': {
    request: REQUEST,
    response: reply(429, {
      name: 'rate_limit_exceeded',
      message: 'Too many requests',
      statusCode: 429,
    }),
  },
  'http-500': {
    request: REQUEST,
    response: reply(500, {
      name: 'application_error',
      message: 'Something went wrong',
      statusCode: 500,
    }),
  },
} satisfies Record<string, HandwrittenExchange>

export type ResendExchangeName = keyof typeof handwritten

export const resendExchanges = exchangeLibrary<ResendExchangeName>(
  'resend',
  handwritten,
)
