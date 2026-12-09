// The app's source of PIN randomness: Node's cryptographic random numbers. It sits outside model/ so the pure rules,
// and with them the module's pure door, never load node:crypto.
import { randomInt } from 'node:crypto'
import type { PinRandom } from './model/pin'

export const cryptoPinRandom: PinRandom = (maxExclusive) =>
  randomInt(maxExclusive)
