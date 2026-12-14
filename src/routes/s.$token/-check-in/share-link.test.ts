import { describe, expect, test } from 'vitest'
import { copyLink, shareLink } from './share-link'
import type { LinkSharer } from './share-link'

const URL_TO_SHARE = 'https://stay.example.test/s/fake-token/check-in'

/** A fake of the browser's navigator: records what it was asked to share or copy. */
function fakeNavigator(
  options: {
    readonly share?: 'resolves' | 'aborts' | 'refuses' | 'absent'
    readonly clipboard?: 'resolves' | 'refuses' | 'absent'
  } = {},
) {
  const shared: Array<ShareData> = []
  const copied: Array<string> = []
  const share = options.share ?? 'absent'
  const clipboard = options.clipboard ?? 'resolves'
  const sharer: LinkSharer = {
    ...(share === 'absent'
      ? {}
      : {
          share: (data: ShareData) => {
            shared.push(data)
            if (share === 'aborts')
              return Promise.reject(new DOMException('', 'AbortError'))
            if (share === 'refuses')
              return Promise.reject(new DOMException('', 'NotAllowedError'))
            return Promise.resolve()
          },
        }),
    ...(clipboard === 'absent'
      ? {}
      : {
          clipboard: {
            writeText: (text: string) => {
              if (clipboard === 'refuses')
                return Promise.reject(new DOMException('', 'NotAllowedError'))
              copied.push(text)
              return Promise.resolve()
            },
          },
        }),
  }
  return { sharer, shared, copied }
}

describe('shareLink', () => {
  test('uses the share sheet when the browser has one', async () => {
    const { sharer, shared, copied } = fakeNavigator({ share: 'resolves' })
    expect(await shareLink(sharer, URL_TO_SHARE)).toBe('shared')
    expect(shared).toEqual([{ url: URL_TO_SHARE }])
    expect(copied).toEqual([])
  })

  test('falls back to copying the link when there is no share sheet', async () => {
    const { sharer, copied } = fakeNavigator({ share: 'absent' })
    expect(await shareLink(sharer, URL_TO_SHARE)).toBe('copied')
    expect(copied).toEqual([URL_TO_SHARE])
  })

  test('falls back to copying when the share sheet is refused', async () => {
    const { sharer, copied } = fakeNavigator({ share: 'refuses' })
    expect(await shareLink(sharer, URL_TO_SHARE)).toBe('copied')
    expect(copied).toEqual([URL_TO_SHARE])
  })

  test('does nothing more when the guest closes the share sheet', async () => {
    const { sharer, copied } = fakeNavigator({ share: 'aborts' })
    expect(await shareLink(sharer, URL_TO_SHARE)).toBe('cancelled')
    expect(copied).toEqual([])
  })

  test('says it failed when neither sharing nor copying works', async () => {
    const { sharer } = fakeNavigator({ share: 'absent', clipboard: 'refuses' })
    expect(await shareLink(sharer, URL_TO_SHARE)).toBe('failed')
    const none = fakeNavigator({ share: 'absent', clipboard: 'absent' })
    expect(await shareLink(none.sharer, URL_TO_SHARE)).toBe('failed')
  })
})

describe('copyLink', () => {
  test('copies the link', async () => {
    const { sharer, copied } = fakeNavigator()
    expect(await copyLink(sharer, URL_TO_SHARE)).toBe('copied')
    expect(copied).toEqual([URL_TO_SHARE])
  })

  test('says it failed without a clipboard, or when the clipboard is refused', async () => {
    expect(
      await copyLink(
        fakeNavigator({ clipboard: 'absent' }).sharer,
        URL_TO_SHARE,
      ),
    ).toBe('failed')
    expect(
      await copyLink(
        fakeNavigator({ clipboard: 'refuses' }).sharer,
        URL_TO_SHARE,
      ),
    ).toBe('failed')
  })
})
