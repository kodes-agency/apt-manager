# Runbook

One page for the owner: what to do when something goes wrong or needs doing by hand. Commands run from a checkout of the
repository on your laptop, with `pnpm install` done. Secrets are never pasted into chats, tickets or the repository.
Why things work as they do: [architecture.md](architecture.md).

**Reaching the production database from a laptop.** The app uses Railway's private network, which a laptop cannot reach. Take
the Postgres service's **public** URL from Railway and add `?sslmode=no-verify` (Railway's certificate is self-signed; the
connection is still encrypted). Use it as `DATABASE_URL` for the scripts below, and for `psql`. Close the public
proxy again when you are done if you opened it for this.

## Where the logs are

Logs are JSON lines in Railway's log view for the `web` service (errors on stderr, the rest on stdout). Search for text, or
filter on `level` (`error`, `warn`, `info`).

- Every request has an id: the `x-request-id` response header (the browser's network panel shows it). Every log line of that
  request has `requestId`. A report like "the page failed at 14:02" is found by that id; a long incoming id is never used.
- Every job run has `runId` (and `job`). Failures to look for: `job_failed`, `job_timed_out`, `job_step_failed`,
  `process_crash`, `config_invalid`, `healthz_config_invalid`, `healthz_database_unreachable`, `required_integration_missing`.
- Errors carry `errorName`, a short `message` and a few stack frames. Names, ID data, PINs and tokens are never logged.

## Sign the owner out everywhere (stolen phone or laptop)

```sh
DATABASE_URL='<public url>?sslmode=no-verify' pnpm exec tsx scripts/revoke-sessions.ts --yes
```

It deletes every session and prints how many. The next admin page asks for the password and the authenticator code again.
Without `--yes` nothing is deleted. Do **not** change `BETTER_AUTH_SECRET` for this: it also makes the authenticator
set-up unreadable.

## Lost password, authenticator or passkey

There is no in-app password reset (the endpoints are closed on purpose).

- **Lost passkey:** sign in with the password and the authenticator code, then add a new passkey on the security page.
- **Lost authenticator app:** sign in with the password and one **recovery code** from the password manager.
- **Lost password, or no recovery codes left:** recreate the owner. This does not touch any stay, guest or audit data.
  1. Connect with `psql` as above and run `delete from auth_user;`. Sessions, the password, the authenticator and the
     passkeys are removed with it (they cascade).
  2. Run `OWNER_EMAIL=<your email> pnpm owner:create` with the same variables the app needs (`DATABASE_URL` as the public
     URL, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `DATA_KEY_V1`, `BEDS24_WEBHOOK_SECRET`; `railway run --environment
     production` supplies them, but check that `DATABASE_URL` is the public one).
  3. It writes the new password, the authenticator setup key and recovery codes to `.secrets/owner-login-<host>.txt`. Add
     the setup key to the authenticator app, move the file's contents to the password manager, delete the file, sign in at
     `/admin/login` and add a passkey. Passkeys are bound to the host name, so a new domain also needs a new passkey.

## A data key leaked (or a routine rotation)

The data keys encrypt guest ID data, door PINs, the lockbox code and the Beds24 token. A rotation makes **new** values safe;
it does not re-encrypt old ones (no script for that exists yet). Old values still name the old key and keep it needed.

1. Make a key: `openssl rand -hex 32`. Put it in the password manager.
2. In Railway, add `DATA_KEY_V2` with it. Keep `DATA_KEY_V1` exactly as it is. Deploy and check `/healthz` answers `ok`.
3. Set `DATA_KEY_CURRENT=v2` and deploy. New and rewritten values now use `v2`.
4. **Never remove or change `DATA_KEY_V1`.** If you do, every value that names it becomes unreadable and the alert "Guest
   names cannot be read" appears. Values written under `v1` leave only as their rows are rewritten or purged by retention (up
   to the ID retention period).
5. The ЕСТИ row hashes use a key derived from `DATA_KEY_V1`, never from the current key, so the rotation changes no hash. If
   `DATA_KEY_V1` is ever to be retired (not before every value that names it is gone), first run
   `DATA_KEY_V1=<v1> pnpm exec tsx scripts/print-row-hash-key.ts --yes`, set the printed value as `ROW_HASH_KEY` (it is a
   secret as strong as the key) and deploy. While `DATA_KEY_V1` is set, any other `ROW_HASH_KEY` stops the app from starting.
6. If the leak included the database, also rotate the vendor tokens (Beds24, SwitchBot, Telegram, Resend) and sign the owner
   out everywhere (above).

## A job is stuck: release its lease

Normally a lease ends by itself: 7.5 minutes for the 5-minute job, 14 for the pull and 21 for the daily job. A late run that
finally ends releases its own. Only force it when the logs show the run is gone (a crash, a hard kill) and waiting is not an
option, because a released lease lets the next run start beside one that is still working.

```sql
select name, holder, expires_at from job_lease;
-- names: every-5-minutes, pull-bookings, daily-checks
delete from job_lease where name = 'every-5-minutes';
```

The next scheduled mark takes the lease again.

## Pause door codes or guest messages on purpose

Tick "Pause door codes" (no SwitchBot calls from the jobs: use it for keypad work) or "Pause door-code messages in the
booking chat" under Settings, Pauses; it applies at the next run, and unticking it resumes. The same pauses can be set
with `DOOR_CODES=off` or `GUEST_MESSAGES=off` on the `web` service in Railway and a redeploy; remove the variable (or set
`on`) and redeploy to resume. Either one pauses. The admin header lists what is paused and which switch holds it, and
nothing alerts about a pause. While door codes are paused, "Revoke now" does not touch
the keypad: the code keeps working until door codes are switched back on. Only the values `on` and `off` are accepted.

## Before deploying a migration with new database rules

Migrations that add constraints (0010 did) add them `NOT VALID`, which lets the deploy through but locks any old row that
breaks a rule from being updated at all. So, before the deploy, against production and then staging:

```sh
psql "$DATABASE_URL" -f scripts/check-constraints.sql
```

No rows means all is well. Every row listed (rule, table, row id; no personal data) must be fixed first. Afterwards, run
`ALTER TABLE <table> VALIDATE CONSTRAINT <rule>;` for each CHECK to check the old rows too; it does not block writes.
A migration that drops, renames or tightens something needs the two-step (expand, then contract) approach in
[architecture.md, section 8](architecture.md#8-environments-secrets-ci).

## Restore from a Railway backup

Backups of the Postgres service are on in production. A restore replaces the data with the backup's: everything since the
backup is lost (stays, guests, check-ins, alerts), so decide first, and prefer restoring into a copy to look at it.

1. In Railway, open the Postgres service of the `production` environment, its backups, and pick the backup. The command line
   has the same: `railway postgres backup restore <ID>` (see Railway's documentation, "Point-in-time recovery" and volume
   backups, for the current steps and for a restore to a point in time).
2. After the restore, redeploy `web` so the pre-deploy step runs any migration the restored database lacks, and check `/healthz`.
3. The app converges on its own: the next pull reads Beds24 again, and the reconciler compares the keypads with the grants. Check
   the admin header and the alerts after the first 5-minute run. Door codes made after the backup exist on the keypads without a
   row; the daily cleanup removes only codes with this environment's prefix.
4. A restored database needs the same `DATA_KEY_V1` it was written with. If the "Guest names cannot be read" alert appears, the
   key is wrong.

## Refresh the contract fixtures

SwitchBot, Telegram and Resend only from the **staging** environment, never production. Beds24 has one account, the live one
(staging has no Beds24 token), so its recorder reads the live account and needs `--live-account` to say you know that. This
sends real, harmless requests (and for some vendors a test message).

```sh
railway run --environment staging pnpm record:switchbot            # reads only; add --with-writes to create and delete one test code
BEDS24_REFRESH_TOKEN=... pnpm record:beds24 --live-account         # live account, reads only; --probe-message-refusal adds one message to a booking that does not exist
railway run --environment staging pnpm record:telegram            # two short messages to the staging chat
railway run --environment staging pnpm record:resend              # one email to the staging inbox
```

Add `--dry-run` to see what would be written without writing. The staging scripts refuse to run when the environment is
production or not named; all of them redact credentials and identifiers, and write nothing if a leak check fails. Then run `pnpm test` and commit the files
in `test/fixtures/<vendor>/recorded/`.
