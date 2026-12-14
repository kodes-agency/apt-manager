import { AwsClient } from 'aws4fetch'
import { AWS_REGION_FORMAT } from '#/platform/aws-region'
import { requestJson } from '#/platform/http'
import type { HttpReply, HttpFailure } from '#/platform/http'
import { err } from '#/shared/result'
import type { Result } from '#/shared/result'

export interface AlertCredentials {
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly region: string
}

export interface AwsConfig extends AlertCredentials {
  readonly fetchImpl?: typeof fetch
}

const operations = {
  ses: {
    host: 'email',
    path: '/v2/email/outbound-emails',
    contentType: 'application/json',
    timeoutMs: 10000,
  },
  monitoring: {
    host: 'monitoring',
    path: '/',
    contentType: 'application/x-www-form-urlencoded',
    timeoutMs: 5000,
  },
} as const

/** Use aws4fetch only to sign. Our HTTP layer sets the timeout and never retries a POST. */
export async function signedPost(
  config: AwsConfig,
  service: keyof typeof operations,
  body: string,
): Promise<Result<HttpReply, HttpFailure>> {
  const { region, accessKeyId, secretAccessKey, fetchImpl = fetch } = config
  if (!AWS_REGION_FORMAT.test(region) || !accessKeyId || !secretAccessKey)
    return err({ kind: 'network' })
  const op = operations[service]
  const url = new URL(
    'https://' + op.host + '.' + region + '.amazonaws.com' + op.path,
  )
  return requestJson(
    url,
    {
      method: 'POST',
      headers: { 'content-type': op.contentType },
      body,
      redirect: 'error',
    },
    {
      service,
      retries: 0,
      timeoutMs: op.timeoutMs,
      fetchImpl: async (_, init) => {
        const signer = new AwsClient({
          region,
          service,
          accessKeyId,
          secretAccessKey,
        })
        const signed = await signer.sign(url, init)
        const reply = await fetchImpl(url, { ...init, headers: signed.headers })
        // PutMetricData returns XML. Its status is the receipt and there is no JSON payload to parse.
        if (service !== 'monitoring' || !reply.ok) return reply
        await reply.body?.cancel().catch(() => undefined)
        return new Response(null, { status: reply.status })
      },
    },
  )
}
