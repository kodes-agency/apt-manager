// The report page's server functions (/s/$token/report). Both open the link first (generic refusal, failure limit);
// the send is a POST. The validator only bounds the sizes; the flow checks the category list, the text length and
// the client id exactly (src/modules/problems/model/report.ts).
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { getServices } from '#/container'
import {
  answerRefusedOpen,
  guestTokenInput,
  openLinkForRequest,
} from './open-link'
import {
  answerOf,
  loadReportPage,
  refusalFor,
  sendReport,
} from './problems-work'
import type { GuestProblemsView, SendAnswer } from './problems-work'

const NOT_FOUND = 404
const TOO_MANY = 429
const SERVICE_UNAVAILABLE = 503
// A UUID is 36 characters; the categories are short codes; the text is at most 2000 characters after trimming.
const MAX_CLIENT_ID = 64
const MAX_CATEGORY = 32
const MAX_MESSAGE_INPUT = 4000

export type GuestProblemsAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ok'; readonly view: GuestProblemsView }

export const getGuestProblems = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<GuestProblemsAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      answerRefusedOpen(opened.kind)
      return { kind: 'unavailable' }
    }
    return { kind: 'ok', view: await loadReportPage(services, opened) }
  })

export type SendReportAnswer = SendAnswer

export const sendProblemReportFn = createServerFn({ method: 'POST' })
  .validator(
    guestTokenInput.extend({
      clientId: z.string().max(MAX_CLIENT_ID),
      category: z.string().max(MAX_CATEGORY),
      message: z.string().max(MAX_MESSAGE_INPUT),
    }),
  )
  .handler(async ({ data }): Promise<SendReportAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      const answer = refusalFor(opened.kind)
      setResponseStatus(answer.kind === 'try_later' ? TOO_MANY : NOT_FOUND)
      return answer
    }
    const { clientId, category, message } = data
    const answer = answerOf(
      await sendReport(services, opened, { clientId, category, message }),
    )
    // The stay was busy: the phone keeps the report and sends it again.
    if (answer.kind === 'try_later') setResponseStatus(SERVICE_UNAVAILABLE)
    return answer
  })
