// Makes the app's icons and web app manifest again (dev only): `pnpm tsx scripts/make-icons.ts`.
// Draws them from scripts/icons.ts (the brand and the Keycard tokens), renders the PNGs in the Playwright Chromium the
// tests already use (no extra dependency), and writes public/icons/* and public/manifest.webmanifest. Commit the
// result; scripts/icons.test.ts fails while the committed files differ from what this would write.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { WEB_MANIFEST_PATH } from '#/shared/app-icons'
import { ICON_FILES, PNG_ICONS, iconSvg, webManifest } from './icons'

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url))

async function write(publicPath: string, content: string | Buffer) {
  const file = `${PUBLIC_DIR}${publicPath}`
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
  process.stdout.write(`wrote public${publicPath}\n`)
}

async function main(): Promise<void> {
  await write(ICON_FILES.favicon, iconSvg('favicon'))
  await write(WEB_MANIFEST_PATH, `${JSON.stringify(webManifest(), null, 2)}\n`)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 })
    const owner = await readFile(`${PUBLIC_DIR}/icons/owner.svg`, 'utf8')
    const ownerIcons = [180, 192, 512].map((size) => ({
      size,
      file: `/icons/owner-${size}.png`,
      shape: 'owner' as const,
    }))
    for (const icon of [...PNG_ICONS, ...ownerIcons]) {
      await page.setViewportSize({ width: icon.size, height: icon.size })
      const svg = Buffer.from(
        icon.shape === 'owner' ? owner : iconSvg(icon.shape),
      ).toString('base64')
      await page.setContent(
        `<html><body style="margin:0"><img alt="" width="${icon.size}" height="${icon.size}" src="data:image/svg+xml;base64,${svg}"></body></html>`,
      )
      await write(
        icon.file,
        await page.screenshot({ type: 'png', omitBackground: true }),
      )
    }
  } finally {
    await browser.close()
  }
}

await main()
