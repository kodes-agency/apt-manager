// /licences: the open-source notices for what the guest pages ship, linked from the check-in page footer. The document
// scanner runs tesseract.js (Apache-2.0) with the Doubango MRZ model (BSD-3-Clause) and the `mrz` parser (MIT); the
// pages are set in Manrope and Cormorant Garamond (SIL Open Font License 1.1). The OCR engine's WebAssembly has
// Leptonica and its image libraries compiled in, and tesseract.js bundles a few small libraries, whose notices are linked below. The full Apache
// texts are served with the OCR files (public/ocr), every other licence text from public/notices; the short licences
// of the scanner's own parts are printed here in full, as they ask.
import { createFileRoute } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import {
  Card,
  Heading,
  LanguageSwitch,
  PageShell,
  Prose,
  Stack,
  Text,
  defineCatalogue,
  isLocale,
  translator,
} from '#/ui'
import type { Locale } from '#/ui'
import { PROPERTY_BRAND } from '#/shared/brand'

interface LicencesSearch {
  readonly lang?: Locale
}

const messages = defineCatalogue({
  en: {
    title: 'Open-source notices',
    kicker: 'Licences',
    lede: 'The guest pages use these open-source parts. Thank you to their authors.',
    scanner: 'Document scanner (read on your phone only)',
    engine: 'Inside the OCR engine',
    engineLede:
      'The text-reading engine (tesseract.js-core) has these libraries compiled into it.',
    bundled: 'Bundled with tesseract.js',
    fonts: 'Fonts',
    others: 'Other parts',
    othersText: 'These libraries power the guest pages and the Wi-Fi QR code.',
    fullText: 'Full licence text',
  },
  bg: {
    title: 'Лицензи на отворения код',
    kicker: 'Лицензи',
    lede: 'Страниците за гости ползват тези части с отворен код. Благодарим на авторите им.',
    scanner: 'Скенер на документи (чете само на телефона ви)',
    engine: 'Вътре в машината за разпознаване на текст',
    engineLede:
      'Машината за разпознаване на текст (tesseract.js-core) съдържа тези библиотеки.',
    bundled: 'Включени в tesseract.js',
    fonts: 'Шрифтове',
    others: 'Други части',
    othersText:
      'Тези библиотеки се използват за страниците за гости и за QR кода за Wi-Fi.',
    fullText: 'Пълен текст на лиценза',
  },
})

interface Notice {
  readonly name: string
  readonly version: string
  readonly licence: string
  readonly copyright: string
  /** The licence text printed in full, paragraph by paragraph. */
  readonly text?: readonly string[]
  /** Where the full licence text is served from this site. */
  readonly href?: string
}

const BSD_3 = [
  'Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:',
  '1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.',
  '2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.',
  '3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.',
  'THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.',
]

const MIT = [
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
  'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
]

const SCANNER: readonly Notice[] = [
  {
    name: 'tesseract.js',
    version: '7.0.0',
    licence: 'Apache License 2.0',
    copyright: 'Copyright the tesseract.js authors (naptha/tesseract.js)',
    href: '/ocr/LICENSE-tesseract.js.md',
  },
  {
    name: 'tesseract.js-core',
    version: '7.0.0',
    licence: 'Apache License 2.0',
    copyright:
      'Copyright the tesseract.js-core authors; Tesseract OCR, copyright Google and the Tesseract contributors',
    href: '/ocr/LICENSE-tesseract.js-core.txt',
  },
  {
    name: 'tesseractMRZ (mrz.traineddata)',
    version: 'commit 1e7adfe',
    licence: 'BSD 3-Clause License',
    copyright: 'Copyright (c) 2019, DoubangoTelecom. All rights reserved.',
    text: BSD_3,
    href: '/ocr/LICENSE-mrz-traineddata.txt',
  },
  {
    name: 'mrz',
    version: '5.0.2',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2016 cheminfo',
    text: MIT,
  },
]

// Compiled into the tesseract.js-core 7.0.0 WebAssembly (found from strings in the .wasm files). The versions are the
// third_party submodule commits that tesseract.js-core pins at its v7.0.0 tag; the notice texts are copied verbatim
// from those commits.
const ENGINE: readonly Notice[] = [
  {
    name: 'Leptonica',
    version: '1.83.0',
    licence: 'BSD 2-Clause style licence',
    copyright: 'Copyright (C) 2001-2020 Leptonica. All rights reserved.',
    href: '/notices/leptonica.txt',
  },
  {
    name: 'libpng',
    version: '1.6.38',
    licence: 'PNG Reference Library License version 2',
    copyright:
      'Copyright (c) 1995-2020 The PNG Reference Library Authors; Cosmin Truta; Glenn Randers-Pehrson; Andreas Dilger; Guy Eric Schalnat, Group 42, Inc.',
    href: '/notices/libpng.txt',
  },
  {
    name: 'zlib',
    version: '1.2.12',
    licence: 'zlib License',
    copyright: '(C) 1995-2022 Jean-loup Gailly and Mark Adler',
    href: '/notices/zlib.txt',
  },
  {
    name: 'libjpeg',
    version: '9a',
    licence: 'IJG License',
    copyright:
      'This software is based in part on the work of the Independent JPEG Group. Copyright (C) 2014, Thomas G. Lane, Guido Vollbeding.',
    href: '/notices/libjpeg.txt',
  },
  {
    name: 'LibTIFF',
    version: '4.3.0',
    licence: 'LibTIFF License',
    copyright:
      'Copyright (c) 1988-1997 Sam Leffler; Copyright (c) 1991-1997 Silicon Graphics, Inc.',
    href: '/notices/libtiff.txt',
  },
  {
    name: 'GIFLIB',
    version: '5.1.4',
    licence: 'MIT License',
    copyright: 'Copyright (c) 1997 Eric S. Raymond',
    href: '/notices/giflib.txt',
  },
  {
    name: 'libwebp',
    version: 'in tesseract.js-core 7.0.0',
    licence: 'BSD 3-Clause License, with the WebM patent grant',
    copyright: 'Copyright (c) 2010, Google Inc. All rights reserved.',
    href: '/notices/libwebp.txt',
  },
  {
    name: 'Emscripten',
    version: 'runtime and JavaScript glue',
    licence: 'MIT License or University of Illinois/NCSA Open Source License',
    copyright: 'Copyright (c) 2010-2014 Emscripten authors',
    href: '/notices/emscripten.txt',
  },
]

// Bundled by tesseract.js 7.0.0 into its worker (worker.min.js) and into the page's scanner chunk.
const BUNDLED: readonly Notice[] = [
  {
    name: 'regenerator-runtime',
    version: '0.13.11',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2014-present, Facebook, Inc.',
    href: '/notices/regenerator-runtime.txt',
  },
  {
    name: 'is-url',
    version: '1.2.4',
    licence: 'MIT License',
    copyright: 'The is-url authors (segmentio/is-url)',
    href: '/notices/is-url.txt',
  },
  {
    name: 'bmp-js',
    version: '0.1.0',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2014 @丝刀口',
    href: '/notices/bmp-js.txt',
  },
  {
    name: 'zlib.js',
    version: '0.3.1',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2012 imaya',
    href: '/notices/zlibjs.txt',
  },
  {
    name: 'idb-keyval',
    version: '6.3.0',
    licence: 'Apache License 2.0',
    copyright: 'Copyright 2016, Jake Archibald',
    href: '/notices/idb-keyval.txt',
  },
  {
    name: 'wasm-feature-detect',
    version: '1.10.1',
    licence: 'Apache License 2.0',
    copyright: 'Copyright the wasm-feature-detect authors (Surma)',
    href: '/notices/wasm-feature-detect.txt',
  },
  {
    name: 'buffer, ieee754 and base64-js',
    version: 'bundled in worker.min.js',
    licence: 'MIT License; ieee754 under the BSD 3-Clause License',
    copyright:
      'Feross Aboukhadijeh and contributors; base64-js, Jameson Little',
    href: '/ocr/tesseract-7.0.0/worker.min.js.LICENSE.txt',
  },
]

const FONTS: readonly Notice[] = [
  {
    name: 'Manrope',
    version: '@fontsource-variable/manrope 5.3.2',
    licence: 'SIL Open Font License 1.1',
    copyright:
      'Copyright 2019 The Manrope Project Authors (https://github.com/googlefonts/manrope)',
    href: '/notices/OFL-manrope.txt',
  },
  {
    name: 'Cormorant Garamond',
    version: '@fontsource-variable/cormorant-garamond 5.3.1',
    licence: 'SIL Open Font License 1.1',
    copyright:
      'Copyright 2015 The Cormorant Project Authors (https://github.com/CatharsisFonts/Cormorant)',
    href: '/notices/OFL-cormorant-garamond.txt',
  },
]

// What the pages' main script (the entry chunk of the production build) contains from node_modules, besides the fonts
// above. The versions are the installed ones; the notice texts are the packages' own LICENSE files. The TanStack
// packages of one family share one text. uuid is used by the server only and is not in the browser build.
const PAGE_PARTS: readonly Notice[] = [
  {
    name: 'qrcode.react',
    version: '4.2.0',
    licence: 'ISC License (includes QR Code Generator, MIT License)',
    copyright: 'Copyright (c) 2015, Paul O’Shannessy and (c) Project Nayuki',
    href: '/notices/qrcode-react.txt',
  },
  {
    name: 'React',
    version: '19.3.1',
    licence: 'MIT License',
    copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
    href: '/notices/react.txt',
  },
  {
    name: 'React DOM',
    version: '19.3.1',
    licence: 'MIT License',
    copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
    href: '/notices/react-dom.txt',
  },
  {
    name: 'scheduler and use-sync-external-store',
    version: '0.28.0 and 1.7.0',
    licence: 'MIT License',
    copyright: 'Copyright (c) Meta Platforms, Inc. and affiliates.',
    href: '/notices/scheduler.txt',
  },
  {
    name: 'TanStack Router',
    version: '@tanstack/react-router 1.171.0, with router-core and history',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2021-present Tanner Linsley',
    href: '/notices/tanstack-router.txt',
  },
  {
    name: 'TanStack Start',
    version: '@tanstack/react-start 1.170.1, with its client packages',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2021-present Tanner Linsley',
    href: '/notices/tanstack-start.txt',
  },
  {
    name: 'TanStack Store',
    version: '@tanstack/store 0.11.3 and @tanstack/react-store 0.11.4',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2021 Tanner Linsley',
    href: '/notices/tanstack-store.txt',
  },
  {
    name: 'Zod',
    version: '4.6.7',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2025 Colin McDonnell',
    href: '/notices/zod.txt',
  },
  {
    name: 'seroval and seroval-plugins',
    version: '1.8.6 and 1.8.1',
    licence: 'MIT License',
    copyright: 'Copyright (c) 2025 Alexis Munsayac',
    href: '/notices/seroval.txt',
  },
  {
    name: 'cookie-es',
    version: '3.1.1',
    licence: 'MIT License',
    copyright:
      'Copyright (c) Pooya Parsa; cookie parsing based on cookie, Copyright (c) 2012-2014 Roman Shtylman, 2015 Douglas Christopher Wilson',
    href: '/notices/cookie-es.txt',
  },
]

export const Route = createFileRoute('/licences')({
  validateSearch: (search: Record<string, unknown>): LicencesSearch =>
    isLocale(search.lang) ? { lang: search.lang } : {},
  head: () => ({ meta: [{ title: 'Open-source notices' }] }),
  component: Licences,
})

/** Long addresses may break after a slash, so a narrow phone never scrolls sideways. */
function breakable(text: string): ReactNode {
  return text
    .split('/')
    .flatMap((part, index) =>
      index === 0 ? [part] : [<wbr key={index} />, `/${part}`],
    )
}

function NoticeCard({
  notice,
  fullText,
}: {
  readonly notice: Notice
  readonly fullText: string
}) {
  return (
    <Card>
      <Stack gap="xs">
        <Heading level={3} size="sm">
          {notice.name}
        </Heading>
        <Text size="sm" tone="soft">
          {notice.version} · {notice.licence}
        </Text>
        <Text size="sm">{breakable(notice.copyright)}</Text>
        {notice.text ? (
          <Prose>
            {notice.text.map((paragraph) => (
              <p key={paragraph.slice(0, 40)}>{paragraph}</p>
            ))}
          </Prose>
        ) : null}
        {notice.href ? (
          <Text size="sm">
            <a href={notice.href}>{fullText}</a>
          </Text>
        ) : null}
      </Stack>
    </Card>
  )
}

function Licences() {
  const { lang } = Route.useSearch()
  const locale: Locale = lang ?? 'en'
  const t = translator(messages, locale)
  return (
    <PageShell
      variant="guest"
      locale={locale}
      brand={PROPERTY_BRAND}
      languageSwitch={
        <LanguageSwitch current={locale} hrefFor={(next) => `?lang=${next}`} />
      }
    >
      <Stack gap="xl">
        <Stack gap="sm">
          <Heading level={1} kicker={t('kicker')}>
            {t('title')}
          </Heading>
          <Text>{t('lede')}</Text>
        </Stack>
        <section aria-labelledby="licences-scanner">
          <Stack gap="md">
            <Heading level={2} size="md" id="licences-scanner">
              {t('scanner')}
            </Heading>
            {SCANNER.map((notice) => (
              <NoticeCard
                key={notice.name}
                notice={notice}
                fullText={t('fullText')}
              />
            ))}
          </Stack>
        </section>
        <section aria-labelledby="licences-engine">
          <Stack gap="md">
            <Heading level={2} size="md" id="licences-engine">
              {t('engine')}
            </Heading>
            <Text>{t('engineLede')}</Text>
            {ENGINE.map((notice) => (
              <NoticeCard
                key={notice.name}
                notice={notice}
                fullText={t('fullText')}
              />
            ))}
          </Stack>
        </section>
        <section aria-labelledby="licences-bundled">
          <Stack gap="md">
            <Heading level={2} size="md" id="licences-bundled">
              {t('bundled')}
            </Heading>
            {BUNDLED.map((notice) => (
              <NoticeCard
                key={notice.name}
                notice={notice}
                fullText={t('fullText')}
              />
            ))}
          </Stack>
        </section>
        <section aria-labelledby="licences-fonts">
          <Stack gap="md">
            <Heading level={2} size="md" id="licences-fonts">
              {t('fonts')}
            </Heading>
            {FONTS.map((notice) => (
              <NoticeCard
                key={notice.name}
                notice={notice}
                fullText={t('fullText')}
              />
            ))}
          </Stack>
        </section>
        <section aria-labelledby="licences-others">
          <Stack gap="md">
            <Heading level={2} size="md" id="licences-others">
              {t('others')}
            </Heading>
            <Text>{t('othersText')}</Text>
            {PAGE_PARTS.map((notice) => (
              <NoticeCard
                key={notice.name}
                notice={notice}
                fullText={t('fullText')}
              />
            ))}
          </Stack>
        </section>
      </Stack>
    </PageShell>
  )
}
