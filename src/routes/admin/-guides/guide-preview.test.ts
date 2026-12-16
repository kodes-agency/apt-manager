import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test, expect } from 'vitest'
import type { GuideEditorView } from '#/server/admin/guides-work'
import type { BlockDraft } from './draft'
import { GuidePreview } from './GuidePreview'
import { StepFields } from './StepFields'
import { PhotoPicker } from './PhotoPicker'

const title = { en: 'Way in', bg: 'Вход' }
const updatedAt = '2026-10-15T12:00:00Z'
const view: GuideEditorView = {
  kind: 'ok',
  apartments: [],
  guide: {
    title,
    updatedAt,
    id: 'guide',
    slug: 'way-in',
    category: 'entrance',
    apartmentId: null,
    publishedAt: null,
    status: 'draft',
    visibility: 'before_check_in',
    sortOrder: 0,
  },
  blocks: [
    { type: 'video', id: 'legacy', updatedAt, content: null },
    {
      type: 'photo',
      id: 'existing',
      updatedAt,
      content: {
        type: 'photo',
        content: { caption: title, mediaId: 'before' },
      },
    },
  ],
}
const draftPhoto = {
  type: 'photo' as const,
  content: { caption: { en: 'New caption', bg: '' }, mediaId: 'after' },
}
function preview(draft: BlockDraft | null) {
  return renderToStaticMarkup(
    createElement(GuidePreview, { view, draft, onBack: () => {} }),
  )
}

test('the owner preview uses only the authenticated route, including for a replacement', () => {
  const saved = preview(null)
  expect(saved).toContain('/api/guide-photos/guide?id=before')
  expect(saved).not.toContain('legacy')
  expect(saved).not.toContain('unsaved')
  const draft = preview({ id: 'existing', content: draftPhoto })
  expect(draft).toContain('/api/guide-photos/guide?id=after')
  expect(draft).not.toContain('id=before')
  expect(draft).toContain('New caption')
  expect(draft).toContain('unsaved')
  expect(draft).not.toContain('/s/')
  expect(draft).not.toContain('storageapi.dev')
})

test('an unfinished block preserves the saved preview and adding a block appends it without replacing the first', () => {
  const partial = preview({ id: 'existing', content: null })
  expect(partial).toContain('Finish this block')
  expect(partial).toContain('id=before')
  const newBlock = preview({ id: null, content: draftPhoto })
  expect(newBlock.indexOf('id=after')).toBeGreaterThan(
    newBlock.indexOf('id=before'),
  )
  expect(newBlock.match(/<figure/g)).toHaveLength(2)
  expect(preview(null)).not.toContain('New caption')
})

test('steps group the two translations with their picture and only offer bulk paste on an empty list', () => {
  const common = {
    guideId: 'guide',
    disabled: false,
    change: () => {},
    onBusy: () => {},
  }
  const draft = renderToStaticMarkup(
    createElement(StepFields, {
      ...common,
      steps: [{ key: 0, text: { en: '', bg: '' } }],
      error: 'Enter directions.',
    }),
  )
  expect(draft).toContain('Paste several steps')
  expect(draft).toContain('Add photo for step 1')
  expect(draft).toContain('Enter directions.')
  const editing = renderToStaticMarkup(
    createElement(StepFields, {
      ...common,
      steps: [
        { key: 0, text: title },
        { key: 1, text: title, mediaId: 'saved' },
      ],
    }),
  )
  expect(editing).not.toContain('Paste several steps')
  expect(editing).toContain('Step 2 (English)')
  expect(editing).toContain('Step 2 (Bulgarian)')
  expect(editing).toContain('Remove photo for step 2')
  expect(editing).toContain('Replace photo for step 2')
  expect(editing).toContain('/api/guide-photos/guide?id=saved')
})

test('the picker supports both the camera and library and offers no active upload control while busy', () => {
  const picker = renderToStaticMarkup(
    createElement(PhotoPicker, {
      guideId: 'guide',
      mediaId: null,
      disabled: true,
      onChange: () => {},
      onBusy: () => {},
    }),
  )
  expect(picker).toContain('image/heic')
  expect(picker).not.toContain('capture=')
  expect(picker).toMatch(/<button[^>]+disabled/)
  expect(picker).toMatch(/<input[^>]+disabled/)
})
