// Builds "phone photo" variants of a specimen inside the browser (canvas) so tests can feed them to the page.
// Variant: card at a fraction of the frame width, centred with an offset, rotated, blurred, on a cluttered background, JPEG.

/** @returns {Promise<Buffer>} JPEG bytes */
export async function degradedPhoto(page, specimenPath, variant) {
  const fs = await import('node:fs')
  const dataUrl = 'data:image/' + (specimenPath.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + fs.readFileSync(specimenPath).toString('base64')
  return degradedFromDataUrl(page, dataUrl, variant)
}

/** Same as degradedPhoto, for a document image given as a data URL (e.g. one rendered in the page). */
export async function degradedFromDataUrl(page, dataUrl, { scale = 0.6, angleDeg = 3, blurPx = 1.2, offsetY = 0.05, quality = 0.75, width = 3024, height = 4032, brightness = 1, offsetX = 0 }) {
  const base64 = await page.evaluate(async ({ dataUrl, scale, angleDeg, blurPx, offsetY, quality, width, height, brightness, offsetX }) => {
    const img = new Image()
    img.src = dataUrl
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    // background: warm table colour with darker grain and some unrelated text
    ctx.fillStyle = '#8a6a4f'
    ctx.fillRect(0, 0, width, height)
    for (let i = 0; i < 400; i += 1) {
      ctx.fillStyle = `rgba(${40 + (i * 37) % 60},${30 + (i * 17) % 40},20,0.15)`
      ctx.fillRect(0, (i * 97) % height, width, 3 + (i % 7))
    }
    ctx.fillStyle = 'rgba(20,20,20,0.6)'
    ctx.font = '60px sans-serif'
    ctx.fillText('RECEIPT 2026-11-22 TOTAL 45.80 EUR', 200, 300)
    const w = width * scale
    const h = (img.height / img.width) * w
    ctx.save()
    ctx.translate(width / 2 + width * offsetX, height / 2 + height * offsetY)
    ctx.rotate((angleDeg * Math.PI) / 180)
    ctx.filter = `blur(${blurPx}px) brightness(${brightness})`
    ctx.drawImage(img, -w / 2, -h / 2, w, h)
    ctx.restore()
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
    return btoa(binary)
  }, { dataUrl, scale, angleDeg, blurPx, offsetY, quality, width, height, brightness, offsetX })
  return Buffer.from(base64, 'base64')
}
