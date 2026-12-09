// Records Telegram Bot API replies into test/fixtures/telegram/recorded/ (redacted) from the STAGING bot, by running
// the real notifier through a recording fetch. Refuses to run for production (scripts/record/guard.ts). Needs:
//
//   RAILWAY_ENVIRONMENT_NAME=staging  TELEGRAM_BOT_TOKEN  TELEGRAM_CHAT_ID
//
//   railway run --environment staging pnpm record:telegram
//
// It sends two short test messages to the staging chat (one with the admin button, one without) and one request with a
// wrong token. The bot token (it sits in the URL path) and the chat id are removed from every file. `--dry-run` makes
// the calls and checks but writes no file.
import { createTelegramNotifier } from '#/integrations/telegram'
import { telegramExchanges } from '../test/fixtures/telegram/exchanges'
import { runRecording } from './record/run'

const ADMIN_URL = 'https://staging.example.test/admin/alerts/contract'
const WRONG_TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw_x'

await runRecording({
  vendor: 'telegram',
  requiredVars: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  secretVars: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  knownNames: telegramExchanges.names,
  plan: {},
  run: async ({ env, recorder, keep }) => {
    const botToken = env.TELEGRAM_BOT_TOKEN ?? ''
    const chatId = env.TELEGRAM_CHAT_ID ?? ''
    const notifier = createTelegramNotifier({
      botToken,
      chatId,
      fetchImpl: recorder.fetchImpl,
    })
    const last = () => recorder.captured().at(-1)

    const withButton = await notifier.send({
      title: 'Contract recording',
      text: 'Test message from the contract recorder; please ignore.',
      urgency: 'normal',
      adminUrl: ADMIN_URL,
    })
    if (!withButton.ok) throw new Error(`send failed: ${withButton.error.kind}`)
    keep('send-message', last())

    const plain = await notifier.send({
      title: 'Contract recording',
      text: 'Test message without a button; please ignore.',
      urgency: 'normal',
    })
    if (!plain.ok) throw new Error(`send failed: ${plain.error.kind}`)
    keep('send-message-plain', last())

    await createTelegramNotifier({
      botToken: WRONG_TOKEN,
      chatId,
      fetchImpl: recorder.fetchImpl,
    }).send({
      title: 'Contract recording',
      text: 'wrong token',
      urgency: 'normal',
    })
    const refused = last()
    if (refused?.status === 401 || refused?.status === 404) {
      keep('http-401', refused)
    } else {
      console.log(
        `A wrong token answered HTTP ${refused?.status}: http-401 not recorded.`,
      )
    }
  },
})
