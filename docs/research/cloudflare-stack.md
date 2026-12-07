# Cloudflare runtime stack research (2026-11-22)

Scope: small single-owner app on TanStack Start (1.x) + Cloudflare Workers + D1 + R2. Method: WebFetch/WebSearch of primary docs. [C] = confirmed on the cited page. [U] = unconfirmed or only from community/search snippets. [J] = my judgment, not a sourced fact.

## 1. TanStack Start on Workers

- Setup: `@cloudflare/vite-plugin` with `cloudflare({ viteEnvironment: { name: "ssr" } })` first in `plugins`, then `tanstackStart()`, `react()`. Remove `nitro()` if present. wrangler `main: "@tanstack/react-start/server-entry"`, `compatibility_flags: ["nodejs_compat"]`. Deploy = `vite build && wrangler deploy`. [C] https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/ ; https://tanstack.com/start/latest/docs/framework/react/guide/hosting
- Bindings (D1, R2, secrets) in server functions, loaders, server routes: `import { env } from "cloudflare:workers"`, then `env.DB`, `env.MY_BUCKET.put(...)`. Types: `wrangler types` (`cf-typegen`). [C] https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/
- Secrets: `wrangler secret put KEY` (redeploys immediately); local in `.dev.vars` or `.env` (gitignore both); readable through `env` from `cloudflare:workers`, including at top level. [C] https://developers.cloudflare.com/workers/configuration/secrets/
- Cron + other handlers in the same Worker: create `src/server.ts` (Start auto-detects it), set wrangler `main: "src/server.ts"`:
  ```ts
  import handler from "@tanstack/react-start/server-entry";
  export default {
    fetch: handler.fetch,
    async scheduled(event, env, ctx) { /* event.cron */ },
  } satisfies ExportedHandler<Env>;
  ```
  Schedule itself goes in wrangler `triggers.crons`. Local test: `curl "http://localhost:<port>/cdn-cgi/local/scheduled?cron=*+*+*+*+*"`. [C] https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/ ; https://tanstack.com/start/latest/docs/framework/react/guide/server-entry-point ; https://developers.cloudflare.com/workers/configuration/cron-triggers/
- Webhook endpoint: a server route, no custom fetch needed:
  ```ts
  // src/routes/webhooks/beds24.ts
  export const Route = createFileRoute('/webhooks/beds24')({
    server: { handlers: { POST: async ({ request }) => { const body = await request.json(); return Response.json({ ok: true }) } } },
  })
  ```
  One handler file per path (`users.ts` + `users.index.ts` collide). Server functions are for same-origin app calls; public endpoints should be server routes. [C] https://tanstack.com/start/latest/docs/framework/react/guide/server-routes ; https://tanstack.com/start/latest/docs/framework/react/guide/server-functions
- Server functions are public HTTP endpoints under `/_serverFn/<id>` (GET default, `createServerFn({ method: 'POST' })`). Auth must be checked inside them (middleware); `beforeLoad` is UX only. Validation method in current docs: `.validator(...)`. [C] https://tanstack.com/start/latest/docs/framework/react/guide/server-functions
- Middleware: `createMiddleware({ type: 'function' }).server(({ next, request }) => ...)`; global via `src/start.ts` `createStart(() => ({ requestMiddleware, functionMiddleware }))`. If you create `src/start.ts`, add `createCsrfMiddleware()` yourself. [C] https://tanstack.com/start/latest/docs/framework/react/guide/middleware
- Limitations: Rsbuild unsupported (Vite only); prerender at build uses local env/bindings; CI needs `CLOUDFLARE_INCLUDE_PROCESS_ENV=true`; do not pass `--config wrangler.jsonc` to deploy (bypasses generated config); `CLOUDFLARE_ENV` must be set at build time for named envs. [C] https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/ ; https://tanstack.com/start/latest/docs/framework/react/guide/hosting
- Note: the Cloudflare Vite plugin adds static `assets`, so `ctx.access` (Access identity) is NOT passed to the Worker; verify the Access JWT yourself (see 5). [C] https://developers.cloudflare.com/workers/configuration/cloudflare-access/

## 2. D1

- EU jurisdiction: `wrangler d1 create <name> --jurisdiction=eu` (or dashboard "Specify jurisdiction", or REST `"jurisdiction": "eu"`). Only at creation, cannot be added or changed later. Jurisdiction beats location hint. Read replicas stay inside the jurisdiction. Location hints (`weur`, `eeur`) are best-effort only. [C] https://developers.cloudflare.com/d1/configuration/data-location/ ; https://developers.cloudflare.com/workers/wrangler/commands/d1/
- Limits (Free / Paid): DB size 500 MB / 10 GB; DBs 10 / 1M; account storage 5 GB / 1 TB; query 30 s; row/string/BLOB 2 MB; 100 bound params per query; 50 / 1,000 queries per Worker invocation (a `batch()` = 1 query); Time Travel 7 / 30 days. [C] https://developers.cloudflare.com/d1/platform/limits/
- Usage: Free 5M rows read + 100k rows written per day; Paid includes 25B reads + 50M writes/month, 5 GB storage, then $0.75/GB-month. [C] https://developers.cloudflare.com/workers/platform/pricing/
- Transactions: D1 is auto-commit. `db.batch([...])` = SQL transaction; one failing statement rolls back the whole batch. No interactive transactions. [C] https://developers.cloudflare.com/d1/worker-api/d1-database/ . Drizzle `db.transaction()` fails on D1 ("transactions are not supported"), issue still open; use `db.batch()`, generate IDs up front (later statements cannot read earlier results). [U, GitHub] https://github.com/drizzle-team/drizzle-orm/issues/2463
- Backups: Time Travel always on, restore to any minute in retention, free; `wrangler d1 time-travel info|restore DB --timestamp=...` (destructive, prints undo bookmark). No clone/fork yet. Longer retention: `wrangler d1 export --remote` or Workflow export to R2. `wrangler d1 migrations apply` captures a backup after applying. [C] https://developers.cloudflare.com/d1/reference/time-travel/ ; https://developers.cloudflare.com/workers/wrangler/commands/d1/
- Encryption: all D1 data incl. metadata encrypted at rest AES-256-GCM, Cloudflare-managed keys (no customer-managed keys mentioned); TLS in transit. [C] https://developers.cloudflare.com/d1/reference/data-security/
- Drizzle: `import { drizzle } from 'drizzle-orm/d1'; const db = drizzle(env.DB)`. [C] https://orm.drizzle.team/docs/connect-cloudflare-d1 . `db.batch()` supported for D1. [C] https://orm.drizzle.team/docs/sqlite/batch-api . drizzle.config: `dialect: 'sqlite'`, `driver: 'd1-http'`, accountId/databaseId/token (token with D1 edit). [C] https://orm.drizzle.team/docs/guides/d1-http-with-drizzle-kit
- Migrations workflow: `drizzle-kit generate` -> `wrangler d1 migrations apply <DB_NAME> --remote` with `migrations_dir = "drizzle"` on the D1 binding (applied list kept in `d1_migrations`). If the ORM writes one folder per migration (`drizzle/0001_x/migration.sql`), also set `migrations_pattern = "drizzle/*/migration.sql"`. Use DB name, not binding name. (`drizzle-kit migrate` over d1-http is the alternative.) [C] https://developers.cloudflare.com/d1/reference/migrations/ ; https://orm.drizzle.team/docs/get-started/d1-new
- Drizzle version state: latest is v1.0.0-rc.6 (2026-11-20), v1 not stable; rc.6 lists breaking changes to migrations and D1 integer handling. Pin versions. [C] https://orm.drizzle.team/docs/latest-releases

## 3. R2 photos / short videos

- EU: `wrangler r2 bucket create <name> --jurisdiction eu` (only at creation, permanent); binding needs `jurisdiction: "eu"`; S3 endpoint `https://<ACCOUNT_ID>.eu.r2.cloudflarestorage.com`. Logpush not supported for jurisdictional buckets. [C] https://developers.cloudflare.com/r2/reference/data-location/ ; https://developers.cloudflare.com/workers/wrangler/commands/r2/
- Presigned PUT: binding cannot presign; needs an R2 API token (access key + secret as Worker secrets) and `aws4fetch` (`signQuery: true, allHeaders: true`) or `@aws-sdk/s3-request-presigner` (needs nodejs_compat). Expiry 1 s to 7 days. Signed Content-Type must match or 403. Only works on the S3 API domain, not custom domains. [C] https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- CORS for browser PUT: bucket policy `AllowedOrigins: [app origin], AllowedMethods: ["PUT"], AllowedHeaders: ["Content-Type"]`; dashboard or `wrangler r2 bucket cors set <BUCKET> --file cors.json`. [C] https://developers.cloudflare.com/r2/buckets/cors/
- Simpler alternative [J]: upload through the Worker and `env.BUCKET.put(key, request.body)` (stream needs known Content-Length). Request body limit 100 MB on Free/Pro zones (413 above). No API token, no CORS. [C] https://developers.cloudflare.com/r2/api/workers/workers-api-reference/ ; https://developers.cloudflare.com/workers/platform/limits/
- Serving: r2.dev public URL is rate-limited, dev only. Custom domain needs the domain as a zone in the same account; enables cache/WAF. Private photos: serve via a Worker route that checks auth and streams from the binding [J]. [C] https://developers.cloudflare.com/r2/buckets/public-buckets/
- Thumbnails: Images binding `env.IMAGES.input(obj.body).transform({ width: 800 }).output({ format: "image/webp" })`, input up to 20 MB, accepts R2 bytes; or `fetch(url, { cf: { image: {...} } })`. Free: 5,000 unique transformations/month (no charge; new ones then fail with 9422, cached ones keep working). Paid: $0.50 per 1,000 beyond 5,000. Images storage ($5/100k) and delivery ($1/100k) only apply if you store in Images, not R2. [C] https://developers.cloudflare.com/images/pricing/ ; https://developers.cloudflare.com/images/transform-images/bindings/
- R2 cost: free 10 GB-month, 1M Class A, 10M Class B per month, egress free; then $0.015/GB-month, $4.50/M A, $0.36/M B. Tiny scale = $0. [C] https://developers.cloudflare.com/r2/pricing/
- Encryption: AES-256-GCM at rest, Cloudflare-managed keys. [C] https://developers.cloudflare.com/r2/reference/data-security/

## 4. Cron Triggers (every 5 min job: SwitchBot + Beds24)

- 5-field cron, UTC; `* * * * *` (1 min) works; changes take up to 15 min to propagate (runs can be missed meanwhile). [C] https://developers.cloudflare.com/workers/configuration/cron-triggers/
- Free vs Paid: cron triggers per account 5 / 1,000; CPU per cron run 10 ms / 30 s default (max 5 min) for intervals under 1 h; wall time 15 min both; subrequests 50 / 10,000 per invocation (fetch AND calls to D1/R2/KV count); requests 100k/day / unlimited; memory 128 MB. Waiting on fetch/D1 does not count as CPU. CPU overrun = error 1102. [C] https://developers.cloudflare.com/workers/platform/limits/
- Paid plan $5/month min: 10M requests + 30M CPU ms included. [C] https://developers.cloudflare.com/workers/platform/pricing/
- Volume: every 5 min = 288 runs/day, ~8,640/month. SwitchBot cap 10,000 calls/day (see esti-switchbot.md). Beds24 API v2 default 100 credits per 5 min per account (200 for EUR 10/mo); Beds24 recommends booking webhooks over polling. [C] https://wiki.beds24.com/index.php/API_V2.0
- [J] Use Workers Paid: Free's 10 ms CPU is tight for React SSR plus JSON/HMAC work, and 50 subrequests (incl. D1 queries) per run is easy to hit. Prefer Beds24 booking webhook -> server route; cron as reconciliation.

## 5. Admin login, one owner, 2FA

(a) Cloudflare Access
- Protect a hostname or path with a self-hosted Access app, or the whole Worker via Workers > Access tab. [C] https://developers.cloudflare.com/workers/configuration/cloudflare-access/
- Login: One-time PIN to approved email (no IdP, PIN valid 10 min, single use; link scanners can burn it) or an IdP. [C] https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/
- MFA: Independent MFA (launched 2026-04-15) = TOTP app (one per user), WebAuthn security keys, platform biometrics (Touch ID/Face ID/Windows Hello); set in Zero Trust > Access settings, per org/app/policy. Plan availability and One-time PIN compatibility not stated. IdP-based MFA enforcement only with Okta, Entra ID, generic OIDC, generic SAML. [C] https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/independent-mfa/ ; https://developers.cloudflare.com/cloudflare-one/access-controls/policies/mfa-requirements/
- Free tier: "free up to 50 users" per Cloudflare pricing page snippets; the fetched pages did not render the number. [U] https://www.cloudflare.com/teams-pricing/
- Worker verification: read `Cf-Access-Jwt-Assertion` header (not the cookie), `jose` `createRemoteJWKSet(new URL(TEAM_DOMAIN + "/cdn-cgi/access/certs"))`, `jwtVerify(token, JWKS, { issuer: TEAM_DOMAIN, audience: POLICY_AUD })`; keys rotate, do not hardcode. [C] https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/ . `ctx.access.getIdentity()` exists but is not passed to Workers with static assets (TanStack Start case). [C] https://developers.cloudflare.com/workers/configuration/cloudflare-access/
- Gotcha [J]: admin pages call `/_serverFn/<id>`, not `/admin/*`, so a path-scoped Access app on `/admin` does not cover their data calls. Use a separate admin hostname on Access AND a function middleware that verifies the JWT on every admin server function/route.

(b) Better Auth + D1 + two-factor
- D1 native since 1.5 (2026-02-28): `database: env.DB`; uses `batch()` for atomicity. [C] https://better-auth.com/blog/1-5
- twoFactor plugin: TOTP, email/SMS OTP, backup codes, trusted device 30 days; adds `twoFactor` table + `user.twoFactorEnabled`; email/password users enable with password. [C] https://www.better-auth.com/docs/plugins/2fa
- TanStack Start: catch-all `src/routes/api/auth/$.ts` -> `auth.handler(request)`; `tanstackStartCookies()` must be the last plugin. [C] https://www.better-auth.com/docs/integrations/tanstack
- Cost [J]: you own password storage, sessions, rate limiting, sign-up lock-down, recovery, and schema migrations.

(c) Passkeys
- `@better-auth/passkey` (SimpleWebAuthn); needs `rpID`, `rpName`, `origin`; `passkey` table; by default register while signed in (`addPasskey`), or `registration.requireSession: false` + `resolveUser` for passkey-first; sign in `authClient.signIn.passkey()`. [C] https://www.better-auth.com/docs/plugins/passkey
- Access also accepts WebAuthn/biometric as the second factor (see (a)).

Recommendation [J]: (a) Cloudflare Access on a dedicated admin hostname, Google/GitHub IdP or One-time PIN + Independent MFA (WebAuthn/biometric preferred, TOTP backup), plus jose JWT check in a TanStack function middleware. Zero auth tables and no password handling. If Independent MFA is not available on the Free plan, use an IdP whose account already has 2FA/passkey. Fallback when an in-app login is wanted: Better Auth with passkey as primary plus TOTP backup codes.

## 6. Notifications

Telegram [C] https://core.telegram.org/bots/tutorial ; https://core.telegram.org/bots/api
1. In Telegram, @BotFather -> `/newbot` -> token (treat as password; store as Worker secret).
2. Owner sends any message (e.g. /start) to the bot; a bot cannot message a user who has not contacted it first.
3. `GET https://api.telegram.org/bot<token>/getUpdates` -> `result[].message.chat.id` = chat id (store as secret). getUpdates does not work while a webhook is set.
4. Send: `POST https://api.telegram.org/bot<token>/sendMessage` JSON `{ chat_id, text, parse_mode: "HTML", disable_notification? }`; text 1-4096 chars after entity parsing. Flood control returns `retry_after`.
5. Inbound commands (optional): `setWebhook` with `secret_token`; verify `X-Telegram-Bot-Api-Secret-Token` in a server route; ports 443/80/88/8443.

Resend [C] https://resend.com/docs/send-with-cloudflare-workers ; https://resend.com/pricing ; https://resend.com/docs/api-reference/rate-limit
- `npm install resend`; `new Resend(env.RESEND_API_KEY).emails.send({ from, to, subject, html })`; returns `{ data, error }` (check error, does not throw). Needs a verified domain; `onboarding@resend.dev` is test only.
- Free: 3,000/month, 100/day, 30-day retention. Rate limit 10 req/s per team; 429 also for `daily_quota_exceeded`.

## 7. Offline PWA

- No official TanStack Start PWA support. vite-plugin-pwa build steps do not run in `vite build` with `tanstackStart()` (Vite Environment API); TanStack issue #4988 open, labeled `needs-upstream-fix` (2026-07-15). Workaround `VitePWA({ integration: { closeBundleOrder: 'pre' } })` reported working (2026-05) in SPA mode on Nitro, not tested with the Cloudflare plugin. [C, GitHub] https://github.com/TanStack/router/issues/4988
- vite-plugin-pwa Environment API PRs #786 and #903 still open, no release. [C, GitHub] https://github.com/vite-pwa/vite-plugin-pwa/issues/786
- Background Sync API is "Limited availability" (not Baseline; not in Safari/iOS per MDN compat). [C] https://developer.mozilla.org/en-US/docs/Web/API/Background_Synchronization_API
- [J] Plan: hand-written `public/sw.js` (or `workbox-build injectManifest` run after `vite build` over the client output dir), registered manually; cache app shell + static assets, network-first for navigations with cached fallback; offline writes to IndexedDB, replay on `online` event and app start (no Background Sync on iOS). Test the built output with `vite preview`.
