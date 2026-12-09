// What a SwitchBot device list may keep in a committed recording, and the fixture ids its real ids become. An
// allowlist, like the Beds24 booking fields: the adapter reads only these, and everything else in a device entry
// (deviceName, remoteName, groupName and whatever SwitchBot adds later) can carry names the owner chose, so it is
// dropped. The keypad's status replies carry no names; their ids are replaced by the same pseudonyms.

/** Device fields the adapter reads (deviceId, deviceType, keyList) plus the two ids the recorder maps. */
export const SWITCHBOT_DEVICE_FIELDS: ReadonlySet<string> = new Set([
  'deviceId',
  'deviceType',
  'hubDeviceId',
  'lockDeviceId',
  'keyList',
])

/** keyList fields the adapter reads; `password` and `iv` are then blanked as secrets. */
export const SWITCHBOT_KEY_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'status',
  'password',
  'iv',
])

const FIXTURE_IDS = {
  keypad: 'C1A2B3C4D5E6',
  lock: 'D0A1B2C3D4E5',
  hub: 'E0F1A2B3C4D5',
}
/** SwitchBot writes a hub id of all zeros for "no hub"; it names nothing and is left alone. */
const NO_HUB = /^0+$/
const ID_FIELDS = ['deviceId', 'lockDeviceId', 'hubDeviceId'] as const

type RawEntry = Partial<Record<(typeof ID_FIELDS)[number], unknown>>

function entriesOf(body: unknown, list: string): readonly RawEntry[] {
  if (typeof body !== 'object' || body === null) return []
  const value = (body as Record<string, unknown>)[list]
  return Array.isArray(value)
    ? value.filter((e): e is RawEntry => typeof e === 'object' && e !== null)
    : []
}

/**
 * Fixture ids for every real id in a device list body (`{ deviceList, infraredRemoteList }`): the first keypad, its
 * lock and its hub get the ids the handwritten fixtures use, every other device, lock, hub and infrared remote a
 * spare id in order of appearance.
 */
export function switchBotPseudonyms(
  body: unknown,
  keypad: string,
): Map<string, string> {
  const devices = entriesOf(body, 'deviceList')
  const remotes = entriesOf(body, 'infraredRemoteList')
  const map = new Map<string, string>([[keypad, FIXTURE_IDS.keypad]])
  const first = devices.find((d) => d.deviceId === keypad)
  if (typeof first?.lockDeviceId === 'string')
    map.set(first.lockDeviceId, FIXTURE_IDS.lock)
  if (typeof first?.hubDeviceId === 'string' && !NO_HUB.test(first.hubDeviceId))
    map.set(first.hubDeviceId, FIXTURE_IDS.hub)
  const ids = [...devices, ...remotes].flatMap((entry) =>
    ID_FIELDS.flatMap((field) => {
      const id = entry[field]
      return typeof id === 'string' && id !== '' && !NO_HUB.test(id) ? [id] : []
    }),
  )
  let spare = 0
  for (const id of ids) {
    if (map.has(id)) continue
    spare += 1
    map.set(id, `CAFE${String(spare).padStart(8, '0')}`)
  }
  return map
}
