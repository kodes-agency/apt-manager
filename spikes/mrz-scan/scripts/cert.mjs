// Self-signed certificate for the https test server (the live camera needs a secure page on a phone). Valid 30 days,
// for localhost and this machine's LAN addresses. The private key stays in .cert/ (git-ignored); nothing is uploaded.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'

const VALID_DAYS = 30
const lanAddresses = Object.values(os.networkInterfaces())
  .flat()
  .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
  .map((entry) => entry.address)
const altNames = ['DNS:localhost', 'IP:127.0.0.1', ...lanAddresses.map((address) => `IP:${address}`)].join(',')

fs.mkdirSync('.cert', { recursive: true, mode: 0o700 })
execFileSync('openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', String(VALID_DAYS),
  '-keyout', '.cert/key.pem', '-out', '.cert/cert.pem',
  '-subj', '/CN=mrz-scan-spike (local test)', '-addext', `subjectAltName=${altNames}`,
  // A server certificate only: never a CA that could vouch for other sites on a phone that trusts it.
  '-addext', 'basicConstraints=critical,CA:FALSE',
  '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment',
  '-addext', 'extendedKeyUsage=serverAuth',
], { stdio: 'ignore' })
fs.chmodSync('.cert/key.pem', 0o600)
process.stdout.write(`Certificate for ${altNames} in .cert/ (valid ${VALID_DAYS} days)\n`)
