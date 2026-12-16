import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { GuideBlockContent } from '#/modules/guides'
import { LocaleProvider } from '#/ui'
import { guidePictures, PhotoViewer } from './GuidePhotos'
import { GuideView } from './GuideView'

const title = { en: 'Getting in', bg: 'Вход' }
const caption = { en: 'West <gate>', bg: 'Западна врата' }
const label = { en: 'Call a taxi', bg: '' }
const blank = { en: '', bg: '' }
const blocks: Array<{ id: string; block: GuideBlockContent }> = [
  { id: 'hello', block: { type: 'text', content: { body: title } } },
  { id: 'one', block: { type: 'photo', content: { caption, mediaId: 'one' } } },
  {
    id: 'two',
    block: {
      type: 'steps',
      content: {
        steps: [
          { text: label },
          { text: title, mediaId: 'two' },
          { text: caption, mediaId: 'one' },
        ],
      },
    },
  },
  { id: 'details', block: { type: 'text', content: { body: caption } } },
  {
    id: 'list',
    block: { type: 'checklist', content: { items: [label, title] } },
  },
  {
    id: 'phone',
    block: { type: 'info_card', content: { label, value: '0123' } },
  },
  {
    id: 'call',
    block: { type: 'link_button', content: { label, url: 'tel:0123' } },
  },
  {
    id: 'site',
    block: {
      type: 'link_button',
      content: { label: title, url: 'https://example.test/' },
    },
  },
  {
    id: 'last',
    block: { type: 'photo', content: { caption: blank, mediaId: 'three' } },
  },
]
const photoUrl = (id: string) => '/photo/' + id
const guide = { blocks, title, category: 'entrance' as const }

test('the gallery follows reading order, retaining the step number and distinct occurrences of a repeated image', () => {
  expect(guidePictures(blocks, photoUrl)).toEqual([
    { key: 'one', src: '/photo/one', description: caption, step: null },
    { key: 'two-1', src: '/photo/two', description: title, step: 2 },
    { key: 'two-2', src: '/photo/one', description: caption, step: 3 },
    { key: 'last', src: '/photo/three', description: blank, step: null },
  ])
})

test('localized step photos keep the guest route, blank captions use accessible numbering and checklist progress starts at zero', () => {
  const html = renderToStaticMarkup(
    createElement(LocaleProvider, {
      locale: 'bg',
      children: createElement(GuideView, { guide, photoUrl }),
    }),
  )
  expect(html.match(/<figure/g)).toHaveLength(4)
  expect(html).toContain('alt="Западна врата"')
  expect(html).toContain('alt="Снимка 4 от 4"')
  expect(html).toContain('aria-label="Увеличете снимка 2 от 4"')
  expect(html).toContain('lang="en">Call a taxi')
  expect(html).toContain('Готови 0 от 2')
  expect(html).toContain('href="tel:0123"')
  expect(html).toContain('rel="noopener noreferrer"')
  expect(html).not.toContain('storageapi.dev')
  expect(html).not.toContain('guide-photos')
})

test('captions are escaped, image alt text is present and the first image loads before lazy later ones', () => {
  const html = renderToStaticMarkup(
    createElement(GuideView, { guide, photoUrl }),
  )
  expect(html).toContain('West &lt;gate&gt;')
  expect(html).not.toContain('<gate>')
  expect(html.match(/<img[^>]+loading="eager"/g)).toHaveLength(1)
  expect(html.match(/<img[^>]+loading="lazy"/g)).toHaveLength(3)
  expect(html.match(/<figcaption/g)).toHaveLength(1)
  expect(html).not.toContain('<dialog')
})

test('large pictures show their step and allow both directions only in multi-photo guides', () => {
  const pictures = guidePictures(blocks, photoUrl)
  const gallery = renderToStaticMarkup(
    createElement(PhotoViewer, { pictures, index: 1, select: () => {} }),
  )
  expect(gallery).toContain('Next photo')
  expect(gallery).toContain('Previous photo')
  expect(gallery).toContain('Photo 2 of 4')
  expect(gallery).toContain('Step 2')
  expect(gallery).toContain('Zoom in')
  const lone = renderToStaticMarkup(
    createElement(PhotoViewer, {
      pictures: pictures.slice(-1),
      index: 0,
      select: () => {},
    }),
  )
  expect(lone).not.toContain('Next photo')
  expect(lone).toContain('Photo 1 of 1')
  expect(lone).toContain('Close photo')
})
