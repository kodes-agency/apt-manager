// Records Resend replies into test/fixtures/resend/recorded/ (redacted) from the STAGING account, by running the real
// notifier through a recording fetch. Refuses to run for production (scripts/record/guard.ts). Needs:
//
//   RAILWAY_ENVIRONMENT_NAME=staging  RESEND_API_KEY  ALERT_EMAIL_FROM  ALERT_EMAIL_TO
//
//   railway run --environment staging pnpm record:resend
//
// It sends one short test email to the staging inbox, and makes two requests that are refused (a wrong key, an invalid
// recipient). The API key and both addresses are removed from every file. `--dry-run` makes the calls and checks but
// writes no file.
import { createResendNotifier } from '#/integrations/resend'
import { resendExchanges } from '../test/fixtures/resend/exchanges'
import { runRecording } from './record/run'

const WRONG_KEY = 're_wrong_key_for_the_contract_recording_0123'
const MESSAGE = {
  title: 'Contract recording',
  text: 'Test email from the contract recorder; please ignore.',
  urgency: 'normal',
} as const

await runRecording({
  vendor: 'resend',
  requiredVars: ['RESEND_API_KEY', 'ALERT_EMAIL_FROM', 'ALERT_EMAIL_TO'],
  secretVars: ['RESEND_API_KEY', 'ALERT_EMAIL_FROM', 'ALERT_EMAIL_TO'],
  knownNames: resendExchanges.names,
  plan: {},
  run: async ({ env, recorder, keep }) => {
    const from = env.ALERT_EMAIL_FROM ?? ''
    const to = env.ALERT_EMAIL_TO ?? ''
    const apiKey = env.RESEND_API_KEY ?? ''
    const last = () => recorder.captured().at(-1)
    const notifier = (key: string, recipient: string) =>
      createResendNotifier({
        apiKey: key,
        from,
        to: recipient,
        fetchImpl: recorder.fetchImpl,
      })

    const sent = await notifier(apiKey, to).send(MESSAGE)
    if (!sent.ok) throw new Error(`send failed: ${sent.error.kind}`)
    keep('send-email', last())

    await notifier(WRONG_KEY, to).send(MESSAGE)
    const wrongKey = last()
    if (wrongKey?.status === 401 || wrongKey?.status === 403) {
      keep('http-401', wrongKey)
    } else {
      console.log(
        `A wrong key answered HTTP ${wrongKey?.status}: http-401 not recorded.`,
      )
    }

    await notifier(apiKey, 'not-an-email').send(MESSAGE)
    const invalid = last()
    if (invalid?.status === 422 || invalid?.status === 400) {
      keep('http-422', invalid)
    } else {
      console.log(
        `An invalid recipient answered HTTP ${invalid?.status}: http-422 not recorded.`,
      )
    }
  },
})
