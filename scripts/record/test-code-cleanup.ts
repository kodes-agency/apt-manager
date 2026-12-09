// The clean-up step of `record:switchbot --with-writes`. The round puts a real code on a real keypad; if any step after
// the create fails (the code is slow to list, a delete is refused, the hub drops a call), that code must still go, and
// if it cannot, the owner has to know its name to delete it in the SwitchBot app. Nothing here prints a PIN.
import type { AccessProvider, DeviceId } from '#/modules/access'

export interface CleanupOutcome {
  /** Names of the test codes deleted now. */
  readonly removed: readonly string[]
  /** One line per code that may still be on the keypad, with the reason. */
  readonly failed: readonly string[]
}

/** Deletes every code named `name` on the keypad (a retried create can leave two). */
export async function removeTestCodes(
  provider: AccessProvider,
  keypad: DeviceId,
  name: string,
): Promise<CleanupOutcome> {
  const listed = await provider.listCodes()
  if (!listed.ok) {
    return {
      removed: [],
      failed: [
        `${name}: the key list could not be read (${listed.error.kind})`,
      ],
    }
  }
  const left = (listed.value.get(keypad) ?? []).filter((c) => c.name === name)
  let removed: readonly string[] = []
  let failed: readonly string[] = []
  for (const code of left) {
    const deleted = await provider.deleteCode(keypad, code.id)
    if (deleted.ok) removed = [...removed, code.name]
    else
      failed = [
        ...failed,
        `${code.name}: delete failed (${deleted.error.kind})`,
      ]
  }
  return { removed, failed }
}
