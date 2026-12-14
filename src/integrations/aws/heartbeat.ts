import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { signedPost } from './signed-post'
import type { AwsConfig } from './signed-post'

// One dimensionless time series. Only the production process may publish a heartbeat.
const body = new URLSearchParams({
  Action: 'PutMetricData',
  Version: '2010-08-01',
  Namespace: 'CheckInFYI/Production',
  'MetricData.member.1.MetricName': 'FiveMinuteJobSuccess',
  'MetricData.member.1.Value': '1',
  'MetricData.member.1.Unit': 'Count',
}).toString()

export async function putJobHeartbeat(
  config: AwsConfig,
): Promise<Result<void, { readonly kind: 'network' | 'status' }>> {
  const result = await signedPost(config, 'monitoring', body)
  if (result.ok) return ok(undefined)
  return err({ kind: result.error.kind === 'status' ? 'status' : 'network' })
}
