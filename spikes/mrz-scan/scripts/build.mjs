// Bundles the photo page (src/app.js) and the live scanner (src/scanner.js) for the browser; shared code goes into
// chunks and tesseract.js becomes a lazy chunk.
import { build } from 'esbuild'

await build({
  entryPoints: ['src/app.js', 'src/scanner.js'],
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2020', 'safari15'],
  minify: true,
  sourcemap: true,
  outdir: 'public/js',
  logLevel: 'info',
})
