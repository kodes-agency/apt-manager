// Handing the stay link to someone else: the phone's share sheet where there is one, else a copy to the clipboard.
// One copy of the logic for "Share with your group" (ShareWithGroup.tsx) and the scanner's "Copy the link" (for an
// in-app browser without the camera). The navigator is passed in, so the fallback is tested without a browser.

/** The parts of `navigator` used here; either may be missing (an old or in-app browser). */
export interface LinkSharer {
  readonly share?: (data: ShareData) => Promise<void>
  readonly clipboard?: { readonly writeText: (text: string) => Promise<void> }
}

export type CopyOutcome = 'copied' | 'failed'
export type ShareOutcome = 'shared' | 'cancelled' | CopyOutcome

export async function copyLink(
  sharer: LinkSharer,
  url: string,
): Promise<CopyOutcome> {
  if (sharer.clipboard === undefined) return 'failed'
  try {
    await sharer.clipboard.writeText(url)
    return 'copied'
  } catch {
    // Permission refused or no secure context: the page says so, and the guest copies the address by hand.
    return 'failed'
  }
}

/**
 * Opens the share sheet with the link. A guest who closes the sheet has chosen not to share, so nothing more
 * happens; any other refusal (an in-app browser that blocks it) falls back to the copy.
 */
export async function shareLink(
  sharer: LinkSharer,
  url: string,
): Promise<ShareOutcome> {
  if (sharer.share !== undefined) {
    try {
      await sharer.share({ url })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError')
        return 'cancelled'
    }
  }
  return copyLink(sharer, url)
}
