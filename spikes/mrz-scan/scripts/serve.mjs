// Tiny static server for the phone test, plus POST /stats that appends anonymous stats (sanitised in stats.mjs).
// Every response carries a strict CSP so the page can only talk to this server. Plain http on PORT; when a
// certificate exists (npm run cert), also https on HTTPS_PORT, which the live camera needs on a phone.
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { sanitiseStats } from './stats.mjs'

const PORT = Number(process.env.PORT || 8787)
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443)
const CERT = Object.freeze({ key: '.cert/key.pem', cert: '.cert/cert.pem' })
const HAS_CERT = fs.existsSync(CERT.key) && fs.existsSync(CERT.cert)
// Loopback pages are already secure contexts (and the e2e runs use them over http), so only LAN visitors are sent on.
const LOOPBACK_HOSTS = Object.freeze(['127.0.0.1', 'localhost', '[::1]'])
const HOST_NAME = /^(\[[0-9a-f:]+\]|[a-z0-9.-]+)$/i
const ROOT = path.resolve('public')
const STATS_FILE = 'stats.jsonl'
const MAX_STATS_BYTES = 8 * 1024
const MAX_STATS_FILE_BYTES = 2 * 1024 * 1024
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.map': 'application/json',
  '.gz': 'application/octet-stream', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
}
const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "connect-src 'self'",
    "img-src 'self' blob: data:", "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
}

function fail(res, status) {
  if (!res.headersSent) res.writeHead(status, SECURITY_HEADERS)
  res.end()
}

function sendFile(res, filePath) {
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) { fail(res, 404); return }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES[path.extname(filePath)] || 'application/octet-stream' })
    fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(res)
  })
}

function receiveStats(req, res) {
  const contentType = String(req.headers['content-type'] || '')
  const origin = req.headers.origin
  if (!contentType.startsWith('application/json')) { fail(res, 415); return }
  if (origin && new URL(origin).host !== req.headers.host) { fail(res, 403); return }
  let body = ''
  req.on('data', (chunk) => {
    body += chunk
    if (body.length > MAX_STATS_BYTES) { fail(res, 413); req.destroy() }
  })
  req.on('end', () => {
    try {
      const size = fs.existsSync(STATS_FILE) ? fs.statSync(STATS_FILE).size : 0
      if (size > MAX_STATS_FILE_BYTES) { fail(res, 507); return }
      const stats = sanitiseStats(JSON.parse(body))
      fs.appendFileSync(STATS_FILE, JSON.stringify({ receivedAt: new Date().toISOString(), ...stats }) + '\n')
      fail(res, 204)
    } catch {
      fail(res, 400)
    }
  })
}

/**
 * On the http port, send page loads from a LAN address to the https port: the live camera only works on a secure page,
 * and a phone may still have the old http address open. Returns true when it redirected.
 */
function redirectedToHttps(req, res) {
  if (!HAS_CERT || (req.method !== 'GET' && req.method !== 'HEAD')) return false
  const host = String(req.headers.host || '').replace(/:\d+$/, '')
  if (!HOST_NAME.test(host) || LOOPBACK_HOSTS.includes(host.toLowerCase())) return false
  const url = new URL(req.url, 'http://localhost')
  res.writeHead(308, { ...SECURITY_HEADERS, Location: `https://${host}:${HTTPS_PORT}${url.pathname}${url.search}` })
  res.end()
  return true
}

function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  if (req.method === 'POST' && url.pathname === '/stats') { receiveStats(req, res); return }
  if (req.method !== 'GET' && req.method !== 'HEAD') { fail(res, 405); return }
  const pathname = decodeURIComponent(url.pathname)
  if (pathname.includes('\0')) { fail(res, 400); return }
  const target = path.resolve(ROOT, '.' + (pathname === '/' ? '/index.html' : pathname))
  if (!target.startsWith(ROOT + path.sep)) { fail(res, 403); return }
  sendFile(res, target)
}

function safeHandle(req, res) {
  try {
    handle(req, res)
  } catch {
    fail(res, 400)
  }
}

function safeHttpHandle(req, res) {
  try {
    if (!redirectedToHttps(req, res)) handle(req, res)
  } catch {
    fail(res, 400)
  }
}

http.createServer(safeHttpHandle).listen(PORT, '0.0.0.0', () => process.stdout.write(`Serving on http://0.0.0.0:${PORT}\n`))
if (HAS_CERT) {
  const options = { key: fs.readFileSync(CERT.key), cert: fs.readFileSync(CERT.cert) }
  https.createServer(options, safeHandle).listen(HTTPS_PORT, '0.0.0.0', () => process.stdout.write(`Serving on https://0.0.0.0:${HTTPS_PORT}\n`))
}

process.on('uncaughtException', (error) => process.stderr.write(`uncaught: ${error.message}\n`))
