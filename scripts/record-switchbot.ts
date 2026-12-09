// Records SwitchBot replies from the STAGING account into test/fixtures/switchbot/recorded/ (redacted), by running the
// real adapter through a recording fetch. The contract suites then replay them (test/contracts). Refuses to run for
// production (scripts/record/guard.ts). Needs, from the staging environment:
//
//   RAILWAY_ENVIRONMENT_NAME=staging  SWITCHBOT_TOKEN  SWITCHBOT_SECRET  ACCESS_CODE_PREFIX (aptm-s-)
//
//   railway run --environment staging pnpm record:switchbot
//   railway run --environment staging pnpm record:switchbot --with-writes
//
// Without flags it only reads: the device list, a status call, a call for a device that does not exist and one with a
// wrong token. `--with-writes` also creates one code named <prefix>ctest-1 on the first keypad (valid for 15 minutes),
// waits until the key list shows it, checks that its PIN decrypts to the PIN that was sent (this settles the guess in
// key-password.ts), deletes it and waits for the list to confirm. If any step after the create fails, the code is
// deleted anyway on the way out; if that delete fails too, a warning names the code to remove in the SwitchBot app
// (stopping the script with Ctrl-C skips this). `--dry-run` makes the calls and checks but writes no file. Nothing
// secret is printed. Each device-list entry keeps only the fields the adapter reads (scripts/record/switchbot-fields.ts):
// names the owner chose are dropped, and every device, lock, hub and infrared-remote id becomes a fixture id.
import { randomInt } from 'node:crypto'
import { createSwitchBotProvider } from '#/integrations/switchbot'
import type { AccessProvider, ProviderCode } from '#/modules/access'
import { SWITCHBOT_EXCHANGE_NAMES } from '../test/fixtures/switchbot/exchanges'
import { runRecording } from './record/run'
import type { RecordingSession } from './record/run'
import {
  SWITCHBOT_DEVICE_FIELDS,
  SWITCHBOT_KEY_FIELDS,
  switchBotPseudonyms,
} from './record/switchbot-fields'
import { removeTestCodes } from './record/test-code-cleanup'

const NO_SUCH_DEVICE = 'NOSUCHDEVICE'
const POLL_MS = 5_000
const POLL_TRIES = 12
/** How long the test code would open the door if every clean-up failed. */
const TEST_CODE_MS = 15 * 60_000

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

interface RawDevice {
  deviceId?: string
  lockDeviceId?: string
}

const latest = (session: RecordingSession) => session.recorder.captured().at(-1)

function pinCheck(codes: readonly ProviderCode[], prefix: string): string {
  const own = codes.filter((c) => c.name.startsWith(prefix))
  if (own.length === 0) return 'no code of ours was listed: not checked'
  const decrypted = own.filter((c) => c.pin !== null).length
  return `${decrypted} of ${own.length} listed codes of ours decrypted to a PIN`
}

async function pollList(
  provider: AccessProvider,
  until: (codes: readonly ProviderCode[]) => boolean,
  keypad: string,
): Promise<readonly ProviderCode[] | null> {
  for (let attempt = 0; attempt < POLL_TRIES; attempt += 1) {
    await sleep(POLL_MS)
    const listed = await provider.listCodes()
    const codes = listed.ok ? (listed.value.get(keypad) ?? []) : []
    if (listed.ok && until(codes)) return codes
  }
  return null
}

/** Runs after a round that did not delete its own code: the code must not stay on a real door. */
async function cleanUp(
  provider: AccessProvider,
  keypad: string,
  name: string,
  endsAt: Date,
): Promise<void> {
  console.log(
    `The write round did not finish: removing ${name} from the keypad.`,
  )
  const failed = await removeTestCodes(provider, keypad, name).then(
    (outcome) => {
      if (outcome.failed.length === 0)
        console.log(
          outcome.removed.length === 0
            ? `${name} is not on the keypad.`
            : `Removed ${name} from the keypad.`,
        )
      return outcome.failed
    },
    (error: unknown) => [
      `${name}: the clean-up stopped (${error instanceof Error ? error.message : 'unknown error'})`,
    ],
  )
  if (failed.length === 0) return
  process.exitCode = 1
  console.error(
    [
      `WARNING: the test code may still open the door until ${endsAt.toISOString()}.`,
      'Delete it by hand in the SwitchBot app:',
      ...failed,
    ].join('\n'),
  )
}

async function writeRound(
  session: RecordingSession,
  provider: AccessProvider,
  keypad: string,
  prefix: string,
): Promise<{ checks: string; pin: string }> {
  const pin = String(randomInt(10_000_000, 99_999_999))
  const name = `${prefix}ctest-1`
  const now = Date.now()
  const endsAt = new Date(now + TEST_CODE_MS)
  // Set once the round's own delete is accepted; until then the code may be on the keypad (a create that answered
  // with an error may still have landed), so the finally below removes it.
  let deletedByRound = false
  try {
    const created = await provider.createCode(keypad, {
      name,
      pin,
      startsAt: new Date(now),
      endsAt,
    })
    if (!created.ok) throw new Error(`createCode failed: ${created.error.kind}`)
    const createCall = latest(session)
    const codes = await pollList(
      provider,
      (list) => list.some((c) => c.name === name),
      keypad,
    )
    const ours = codes?.find((c) => c.name === name)
    if (ours === undefined) {
      throw new Error(`the code ${name} did not show in the key list in time`)
    }
    const matches = ours.pin === pin
    const checks = matches
      ? 'the created code listed a PIN equal to the PIN sent'
      : 'the created code listed a PIN that is NOT the PIN sent (or none)'
    session.keep('create-key', createCall, { pinDecryption: checks })
    const deleted = await provider.deleteCode(keypad, ours.id)
    if (!deleted.ok) throw new Error(`deleteCode failed: ${deleted.error.kind}`)
    deletedByRound = true
    session.keep('delete-key', latest(session))
    const gone = await pollList(
      provider,
      (list) => !list.some((c) => c.name === name),
      keypad,
    )
    console.log(
      gone === null
        ? 'The deleted code is STILL in the key list after a minute (decision 66: report success, keep the code).'
        : 'The deleted code left the key list.',
    )
    return { pin, checks }
  } finally {
    if (!deletedByRound) await cleanUp(provider, keypad, name, endsAt)
  }
}

await runRecording({
  vendor: 'switchbot',
  requiredVars: ['SWITCHBOT_TOKEN', 'SWITCHBOT_SECRET', 'ACCESS_CODE_PREFIX'],
  secretVars: ['SWITCHBOT_TOKEN', 'SWITCHBOT_SECRET'],
  knownNames: SWITCHBOT_EXCHANGE_NAMES,
  plan: {
    ownCodePrefix: process.env.ACCESS_CODE_PREFIX,
    deviceFields: SWITCHBOT_DEVICE_FIELDS,
    keyFields: SWITCHBOT_KEY_FIELDS,
  },
  run: async (session) => {
    const { env, recorder } = session
    const token = env.SWITCHBOT_TOKEN ?? ''
    const secret = env.SWITCHBOT_SECRET ?? ''
    const prefix = env.ACCESS_CODE_PREFIX ?? ''
    const provider = createSwitchBotProvider({
      token,
      secret,
      fetchImpl: recorder.fetchImpl,
      ownCodePrefix: prefix,
    })

    const listed = await provider.listCodes()
    if (!listed.ok) throw new Error(`listCodes failed: ${listed.error.kind}`)
    const listCall = latest(session)
    const keypad = [...listed.value.keys()].at(0)
    if (keypad === undefined) throw new Error('the account lists no keypad')
    const listBody = (listCall?.body as { body?: unknown } | null)?.body
    const devices = (
      (listBody as { deviceList?: RawDevice[] } | undefined)?.deviceList ?? []
    ).filter((d): d is RawDevice => typeof d === 'object')
    const codes = listed.value.get(keypad) ?? []
    const pseudonyms = switchBotPseudonyms(listBody, keypad)
    session.keep('devices-list', listCall, {
      pinDecryption: pinCheck(codes, prefix),
    })

    await provider.getBattery(keypad)
    session.keep('status-keypad', latest(session))
    const lock = devices.find((d) => d.deviceId === keypad)?.lockDeviceId
    if (lock) {
      await provider.getBattery(lock)
      session.keep('status-lock', latest(session))
    }

    await provider.getBattery(NO_SUCH_DEVICE)
    const missing = latest(session)
    if ((missing?.body as { statusCode?: number } | null)?.statusCode === 152) {
      session.keep('error-device-not-found', missing)
    } else {
      console.log(
        'A missing device did not answer statusCode 152: error-device-not-found not recorded.',
      )
    }

    const wrongToken = createSwitchBotProvider({
      token: 'x'.repeat(32),
      secret,
      fetchImpl: recorder.fetchImpl,
    })
    await wrongToken.listCodes()
    const refused = latest(session)
    if (refused?.status === 401) {
      session.keep('http-401', refused)
    } else {
      console.log(
        `A wrong token answered HTTP ${refused?.status}: http-401 not recorded.`,
      )
    }

    if (!session.args.includes('--with-writes')) {
      console.log(
        'Writes (create-key, delete-key) were not recorded: run with --with-writes.',
      )
      return { pseudonyms }
    }
    const round = await writeRound(session, provider, keypad, prefix)
    // The create call has no list reading attached: the PIN check is a fact about the key list.
    console.log(`PIN check on the created code: ${round.checks}`)
    return { pseudonyms, extraSecrets: [round.pin] }
  },
})

console.log(
  'Reminder: the contract needs one code of ours and one that is not (a cleaner, a family code) on the keypad to check the PIN rule.',
)
