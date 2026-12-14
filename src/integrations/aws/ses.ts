import { z } from 'zod'
import type { Notifier, NotifyError, NotifyMessage } from '#/modules/alerts'
import type { HttpFailure } from '#/platform/http'
import { err, ok } from '#/shared/result'
import { signedPost } from './signed-post'
import type { AwsConfig } from './signed-post'

export interface SesConfig extends AwsConfig {
  readonly from: string
  readonly to: string
}

const receipt = z.object({ MessageId: z.string().trim().min(1) })

function failure(error: HttpFailure): NotifyError {
  if (error.kind === 'timeout' || error.kind === 'network') {
    return { kind: 'network', detail: 'SES not reachable' }
  }
  if (error.kind === 'bad_body')
    return { kind: 'unknown', detail: 'SES reply not readable' }
  if (error.status === 401 || error.status === 403)
    return {
      kind: 'unauthorized',
      detail: 'SES refused credentials or permission',
    }
  if (error.status === 429)
    return { kind: 'rate_limited', detail: 'SES rate limit' }
  if (error.status >= 400 && error.status < 500)
    return { kind: 'rejected', detail: 'SES rejected the email' }
  return { kind: 'unknown', detail: 'SES server error' }
}

function content({ title, text, adminUrl }: NotifyMessage) {
  const body =
    adminUrl && !text.includes(adminUrl) ? text + '\n\n' + adminUrl : text
  return {
    Simple: {
      Subject: { Data: title.replace(/[\r\n]+/g, ' '), Charset: 'UTF-8' },
      Body: { Text: { Data: body, Charset: 'UTF-8' } },
    },
  }
}

/** SES SendEmail has no idempotency key. Only the scheduled delivery flow may attempt a later send. */
export function createSesNotifier(config: SesConfig): Notifier {
  return {
    channel: 'email',
    send: async (message) => {
      const result = await signedPost(
        config,
        'ses',
        JSON.stringify({
          FromEmailAddress: config.from,
          Destination: { ToAddresses: [config.to] },
          Content: content(message),
        }),
      )
      if (!result.ok) return err(failure(result.error))
      if (!receipt.safeParse(result.value.body).success) {
        return err({
          kind: 'unknown',
          detail: 'SES returned no message receipt',
        })
      }
      return ok(undefined)
    },
  }
}
