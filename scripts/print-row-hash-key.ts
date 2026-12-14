// Prints the ЕСТИ row-hash key derived from DATA_KEY_V1, as 64 hex characters, so the owner can pin it in ROW_HASH_KEY
// before DATA_KEY_V1 is ever retired (the hashes must not change; see src/platform/crypto/derive-key.ts). The app
// refuses to start when ROW_HASH_KEY is set to anything else while DATA_KEY_V1 is set.
//
//   DATA_KEY_V1=... pnpm exec tsx scripts/print-row-hash-key.ts --yes
//
// For Railway, run it with the environment's variables (for example `railway run`). The printed value is a secret, as
// secret as DATA_KEY_V1: paste it straight into the ROW_HASH_KEY variable and do not keep it anywhere else. Without
// --yes nothing secret is printed. The key goes to stdout alone; the warning goes to stderr.
import { derivedRowHashKey } from '#/platform/crypto/derive-key'

const CONFIRM_FLAG = '--yes'

function main(): void {
  if (!process.argv.slice(2).includes(CONFIRM_FLAG)) {
    throw new Error(
      `This prints a secret key. Run it again with ${CONFIRM_FLAG} to go ahead.`,
    )
  }
  const dataKeyV1 = process.env.DATA_KEY_V1
  if (dataKeyV1 === undefined || dataKeyV1 === '') {
    throw new Error('Set DATA_KEY_V1 to the environment’s data key')
  }
  const key = derivedRowHashKey(dataKeyV1).toString('hex')
  process.stderr.write(
    'Warning: the line below is a secret. Set it as ROW_HASH_KEY and do not store or share it anywhere else.\n',
  )
  process.stdout.write(`${key}\n`)
}

try {
  main()
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Row-hash key not printed: ${message}\n`)
  process.exitCode = 1
}
