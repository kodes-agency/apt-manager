# Runbook

One page for the owner: what to do when something goes wrong or needs doing by hand. Commands run from a checkout of the
repository on your laptop, with `pnpm install` done. Secrets are never pasted into chats, tickets or the repository.
Why things work as they do: [architecture.md](architecture.md).

**Reaching the production database from a laptop.** The app uses Railway's private network, which a laptop cannot reach. Take
the Postgres service's **public** URL from Railway and add `?sslmode=no-verify` (Railway's certificate is self-signed; the
connection is still encrypted). Use it as `DATABASE_URL` for the scripts below, and for `psql`. The scripts refuse a URL
that is neither local nor Railway-private and has no such `sslmode`, so the password and the data never cross the internet
in the clear. They, and the app itself, also refuse a URL with any query parameter besides that one `sslmode`: before a
deploy, check that the app's `DATABASE_URL` carries none. Close the public proxy again when you are done if you opened it for this.

What is here: [logs](#where-the-logs-are) · [what each alert means](#what-each-alert-means) · [deploy settings](#deploy-settings-that-live-only-in-railway)
· [a deploy, rollback and a failed migration](#what-happens-on-a-deploy) · [a red monitor or a stale job](#a-monitor-is-red-or-a-job-is-stale)
· [sign-in problems](#sign-the-owner-out-everywhere-stolen-phone-or-laptop) · [keys and tokens](#renew-the-beds24-or-the-switchbot-token)
· [alert channels](#set-up-the-telegram-and-email-channels) · [Expo Host on iPhone](#expo-host-on-iphone) · [a guest's request](#a-guests-erasure-or-access-request)
· [a new domain](#change-the-domain) · [pauses](#pause-door-codes-or-guest-messages-on-purpose) · [backups](#restore-from-a-railway-backup)
· [Getting here](#getting-here) · [the evening-before-departure message](#beds24-auto-action-the-evening-before-departure)

## Where the logs are

Logs are JSON lines in Railway's log view for the `web` service (errors on stderr, the rest on stdout). Search for text, or
filter on `level` (`error`, `warn`, `info`).

- Every request has an id: the `x-request-id` response header (the browser's network panel shows it). Every log line of that
  request has `requestId`. A report like "the page failed at 14:02" is found by that id; a long incoming id is never used.
- Every job run has `runId` (and `job`). Failures to look for: `job_failed`, `job_timed_out`, `job_step_failed`,
  `process_crash`, `config_invalid`, `healthz_config_invalid`, `healthz_database_unreachable`, `required_integration_missing`.
- Errors carry `errorName`, a short `message` and a few stack frames. Names, ID data, PINs and tokens are never logged.

## What each alert means

Alerts are on the Alerts page in the admin and reach you by Telegram and email (**urgent**) or by email only (**normal**).
Each has one open alert per subject. Alerts hold a stay's short id, the apartment, dates, a category and a link, never a
name or a code. A "way in" alert repeats until you acknowledge it; an alert marked "resolve it yourself" is an event that
nothing closes for you (the departure clean-up does after the stay). Every other alert closes by itself when the cause is
gone. The kinds are listed in `src/modules/alerts/model/code-lists.ts`: add a row here when a kind is added.

| Kind | What it means | Urgent? | What to do |
|---|---|---|---|
| `link_not_written` | The app could not confirm the write or direct chat delivery after three attempts | Urgent within 72 h of arrival, otherwise normal | Check the booking chat before using "Resend link". Send manually only if missing. Renew a refused token first. |
| `link_not_opened` | The guest has not opened the link by the set time before arrival | Normal | Message the guest with the ready message on the stay page |
| `checkin_missing` | Arrival is close and check-in is not complete | Normal | Remind the guest |
| `checkin_missing_arrival_day` | Check-in time is near and check-in is still not complete | Urgent, repeats until acknowledged | Contact the guest, or "Release access" if you want them in anyway |
| `code_unconfirmed` | The keypad does not list the guest's code yet | Urgent, repeats until acknowledged | Check the keypad and hub in the SwitchBot app. The next 5-minute run tries again. On the arrival day the guest sees the lockbox code meanwhile |
| `code_failed` | The code could not be made | Urgent, repeats until acknowledged | Check the keypad and hub, then "New door code" on the stay page. The guest sees the lockbox code meanwhile |
| `code_not_working` | The guest pressed "Code not working?" | Urgent, repeats until acknowledged | Help them now (they have the night contact), then acknowledge. Resolve it yourself |
| `code_changed` | The guest had seen a code that has since been replaced | Normal; urgent inside the protection window before check-in | Send the new code with the ready message. Resolve it yourself |
| `held_code` | The stay changed after its code was shown, so the code and link are held | Urgent; repeats until resolved when the code overlaps another stay | Decide on the stay page: "Revoke now" or keep it |
| `revoke_unverified` | A code that should be gone is still on the keypad after three delete tries | Normal; urgent and repeating when it overlaps another stay | Delete the code in the SwitchBot app |
| `near_stay_changed` | A stay whose way in was shown was cancelled, moved or had its dates changed | Urgent | Decide what happens to the code. Resolve it yourself |
| `stay_unassigned` | A booking sits in the virtual Booking.com room, so there is no apartment, code or notes | Urgent | Put the booking in A10 or A11 in Beds24 |
| `problem_report` | A guest sent a problem report | Urgent | Open Problems, read the message, resolve it. Resolve it yourself |
| `device_offline` | A SwitchBot hub or keypad does not answer, so codes cannot be made or checked | Urgent | Check power, Wi-Fi and battery. It clears when the device answers |
| `battery_low` | A keypad or lock battery is low and a guest arrives soon | Normal | Replace the battery |
| `keypad_nearly_full` | A keypad holds almost all the codes it can | Normal | Delete old codes in the SwitchBot app |
| `switchbot_calls_high` | More than half of the day's SwitchBot calls are used | Normal | Look in the logs for a loop or a flapping keypad. SwitchBot refuses everything once the day's calls are spent |
| `sync_failing` | Something keeps failing: the Beds24 pull or webhook, a refused Beds24 or SwitchBot token, or guest names that cannot be decrypted. The title says which | Urgent | Beds24 or SwitchBot "token refused": [renew the token](#renew-the-beds24-or-the-switchbot-token). "Guest names cannot be read": `DATA_KEY_V1` is wrong, see the data key section. Otherwise read `beds24_pull_failed` in the logs |
| `job_stale` | A scheduled job has not succeeded for longer than its interval plus the grace | Normal | [A monitor is red or a job is stale](#a-monitor-is-red-or-a-job-is-stale) |
| `esti_reminder` | Guest details are missing or an ЕСТИ entry is still pending | Normal | Choose **Open ЕСТИ** and [review the stay](#an-ести-reminder-with-nothing-to-export) before uploading anything |
| `lockbox_code_change` | A guest saw the lockbox code and has left | Normal | Change the lockbox code and update the setting. Resolve it yourself |
| `unknown_room` | Old kind: a booking in a room that is not an apartment. Nothing raises it any more; `booking_ignored` replaced it | Normal | Resolve it yourself if an old one shows |
| `times_not_set` | No check-in or check-out time is set, so no door code can be planned | Urgent, repeats until acknowledged | Set both times in Settings |
| `window_invalid` | A time override ends before it starts, so no code can be planned | Urgent, repeats until acknowledged | Fix the times on the stay page |
| `pin_unavailable` | A new PIN could not be made (the PIN length setting, or a full keypad) | Urgent, repeats until acknowledged | Check the keypad and the PIN length setting |
| `device_missing` | A keypad that has codes is not in SwitchBot's device list, or the list came without its codes | Urgent | Check the keypad is still bound to the hub and shows in the SwitchBot app. It clears on the next good read |
| `code_chat_failed` | The door code could not be sent in the booking chat | Normal | Send the code to the guest by hand |
| `booking_ignored` | Beds24 sent a booking the app ignores (a room that is not an apartment, another property, an owner block, a change dated in the future) | Normal | Read the alert text. It clears once the booking is applied or gone |
| `link_missing` | A stay arrives soon and has no written guest link | Urgent, repeats until acknowledged | Check the link cut-over date in Settings and the Beds24 token, then send the link by hand |
| `no_access_point` | The stay's apartment has no active way in (keypad, lockbox or instructions) | Urgent, repeats until acknowledged | Add one in Settings before arrival |
| `door_codes_paused` | Door codes are paused while a guest checks in within 24 h, or a code that should be removed still opens a door | Urgent, repeats until acknowledged | Resume door codes in Settings (or `DOOR_CODES=on` in Railway), or acknowledge if the pause is meant. It resolves when the pause ends |

A run where alerts were due and no send got through, whatever the error, does not raise an alert (nothing could carry it): the
run fails, the monitor is not pinged, and the log says `alerts_undeliverable`. See [a monitor is red](#a-monitor-is-red-or-a-job-is-stale).

## An ЕСТИ reminder with nothing to export

Look under **Missing guest details** on the ЕСТИ page. The app compares the booking count with confirmed guests.
A booking imported after checkout may have no guest records, so there is no CSV row to upload.

- If you added only the booking, choose **Review guests**. Enter the missing details and check which entries are pending.
- If you already registered **everyone** directly in the portal, check the apartment, dates and number of guests.
  For a checked-out stay without any local guest or registration records, choose **Already registered in ЕСТИ** and then
  **Confirm registration**. This records your confirmation in the app and clears that stay's reminder. It sends nothing
  to the portal. Use **Undo confirmation** on the stay to correct a mistake.
- If only some guests were registered in the portal, check each entry. Use **Registered by hand** on the corresponding
  pending guest rows. Upload only the remaining entries and mark the batch submitted once the portal accepts it.

## Deploy settings that live only in Railway

Railway stopped reading `railway.json` on 2026-12-01, so these settings are in the dashboard (service `web`, in `production` and
in `staging`) and not in git. If the service is ever rebuilt, set them again. After a change, check that it was saved: the
Railway CLI's `railway environment config --json` shows what Railway holds (`environment edit --service-config` can answer
"No changes" and save nothing).

| Setting | Must be | Why |
|---|---|---|
| Source | Staging follows `release/guest-v1`. Production follows `master` | Test the candidate before merging |
| Wait for CI | On | A red CI run blocks the deploy. A commit with no run (docs only) is skipped |
| Builder | Railpack, with Node 24 from `.node-version` and pnpm from `packageManager` | Confirm the Node version in the build log |
| Pre-deploy command | `pnpm db:migrate` | Applies new migrations before the new container takes traffic. If it fails, the deploy stops and the old container keeps serving |
| Start command | `pnpm start` | Runs `.output/server/index.mjs` |
| Health check | Path `/healthz`, timeout 60 s | Railway switches over only after a 200 `ok`. A 503 means the configuration is invalid or Postgres is unreachable. It does not compare the migration version |
| Draining seconds | Variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` = `60` | How long the old container may keep running after SIGTERM before Railway kills it. A job run in flight finishes inside it |
| Server shutdown timeout | Variable `SERVER_SHUTDOWN_TIMEOUT` = `25` | Seconds the server waits for requests in flight after SIGTERM. Unset it is 5, which cuts a slow guest request at every deploy. Keep it below the draining seconds |
| `CI`, `TEST` | Not set | The server library turns graceful shutdown off when either is set |
| Restart policy | Restart on failure | The app exits with code 1 on an uncaught exception (`process_crash`) or a bad configuration (`config_invalid`), and Railway must start it again. Not recorded anywhere else: check that it does not say "never" |
| Replicas and sleep | One replica, always on, no sleeping | The scheduled jobs run inside the web process, and the in-memory rate limits (guest link, sign-in, test alert) count per process. The jobs take a Postgres lease, so a second replica would not double them, but each replica would allow the full number of tries |
| Region and database | `europe-west4`; `DATABASE_URL` refers to the Postgres service's private address; scheduled backups on | The app refuses a database address that is not local, Railway-private or encrypted |

Variables are in [architecture.md, section 8](architecture.md#8-environments-secrets-ci).

**Staging configuration.** The app now refuses to start with `OWNER_SECOND_FACTOR=off` while `SWITCHBOT_TOKEN` or
`BEDS24_REFRESH_TOKEN` is set, in any environment. Keep second factor enabled in staging. Rehearse on isolated test data and use a fake provider for automated tests.
Check for active stays before changing any automation or touching a device.

## Release verification

Run the constraint preflight against the target database. Check a current backup exists, CI is green,
and the staging source and deployment SHA match the candidate. Verify readiness, a normal owner login
and the next scheduled run. Check the migration ledger and validate the CHECK constraints still marked
NOT VALID, including guide_category_check after 0015. Migration 0016 keeps both sets of report fields
empty on erasure during a rolling deploy. Keep all data keys and use a fallback build that understands
the encrypted columns and checkout guides. Prefer fixing forward after new-format writes.
Treat promotion to master as a separate approval.

## What happens on a deploy

1. A push to `master` runs CI. With "Wait for CI" on, Railway builds only when it is green.
2. The pre-deploy command applies new migrations while the old container still serves.
3. Railway starts the new container and waits for `/healthz` to answer 200.
4. It switches traffic, then sends the old container SIGTERM. The old container stops its schedules and takes no new
   connections. It answers the requests in flight for up to `SERVER_SHUTDOWN_TIMEOUT` seconds (25), then closes what is
   left. It does not exit by itself: it ends when nothing is left to do, so a job run in flight finishes first. Railway
   kills it when the draining seconds (60) have passed. A run killed that way keeps its lease until it runs out (at most
   7.5 minutes for the 5-minute job) and the next run starts then.
5. For about a minute two containers run side by side. The job leases stop them from running the same job twice; the in-memory
   rate limits allow up to twice their number meanwhile.

**Roll back.** Redeploy the previous good deployment from the service's Deployments list in Railway. Because every release
expands before it contracts (decision 150), the old code still runs against the newer schema. That holds unless the release you
are leaving added a migration with a `-- contract-step:` line (it drops, renames or tightens something): then the old code
may not work against the new schema, so fix forward, or restore the database as a last resort (below). A rollback lasts only
until the next deploy, and the bad commit is still on `master`: revert it there (`git revert`) and push, so CI and Railway
deploy the fix. Afterwards check `/healthz`, the admin header and the first 5-minute run.

**A migration failed in the pre-deploy step.** The deploy shows as failed, no new container starts and the old one keeps serving.
Open the deploy log and find `Migration failed:` with the database's error. The migrator applies the pending migrations in one
transaction, so a failed one leaves nothing half done.

- A lock timeout (10 s) means a long transaction held the table. Deploy again: it retries.
- A rule refusing old rows: run `scripts/check-constraints.sql` (below), fix every row it lists, then deploy again.
- The database is unreachable: check the Postgres service in Railway.
- Never edit a migration that has run anywhere (CI refuses it). Fix forward with a new migration or a data fix.

## A monitor is red or a job is stale

The external monitor (Healthchecks or similar) goes red when the 5-minute job has not pinged for 20 minutes. The ping is sent
only after a **clean** run: no step failed, and in production an integration or channel that is missing counts as failed.
The app raises `job_stale` ("Job not running: <job>") when a watched job (`every-5-minutes`, `run-alert-checks`,
`reconcile-access`, `write-back-links`, `pull-bookings`, `daily-checks`, `purge-expired`) has not succeeded for its
interval plus 20 minutes. A job that is paused on purpose is not watched. Only the external monitor can tell you when the whole
5-minute job is dead, because the alert checks run inside it.

1. Open `/healthz`: 200 `ok` means the configuration is valid and Postgres answers. Check the deployment status in Railway.
2. In the logs, look for the latest of these (see "Where the logs are"):
   - `job_step_failed` names the step that failed. Read its error; a vendor refusing a token is the usual cause.
   - `required_integration_missing` names the integration (Beds24, SwitchBot, the alert channels, the monitor URL). Production
     needs all of them set.
   - `alerts_undeliverable`: alerts were due and no send got through. The `alert_send_failed` lines before it give each
     channel's error kind: verify Telegram, Resend or SES credentials and permissions (`unauthorized`), wait out a spent mail quota
     (`rate_limited`), check `TELEGRAM_CHAT_ID` and `ALERT_EMAIL_TO` (`rejected`), or wait out the vendor (`network`,
     `unknown`).
   - `job_timed_out` or `job_failed`: a vendor call hung or a run broke. The next run starts by itself; if it repeats, the step
     named in the log is the one to look at.
   - `process_crash` or `config_invalid`: the process exited. Railway restarts it; fix the cause in the log.
3. No job lines at all for more than 10 minutes while `/healthz` is fine: the schedules are not running. Look at `job_lease`
   ("A job is stuck"), then restart the service in Railway.
4. After the cause is fixed, the next clean run pings the monitor and the `job_stale` alert closes by itself.

## Sign the owner out everywhere (stolen phone or laptop)

```sh
DATABASE_URL='<public url>?sslmode=no-verify' pnpm exec tsx scripts/revoke-sessions.ts --yes
```

It deletes every session and prints how many. The next admin page asks for the password and the authenticator code again.
Device notifications remain paired separately. From a trusted device, open **Notifications → Other devices**
and remove the lost device. Remove all unfamiliar entries if two devices look alike.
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
  4. Open **More → Notifications** with the replacement account. This retires the previous account's pairings.
     Turn on push and send a test on each device you still own. The old account stops receiving new alerts when deleted.

## A lost `BETTER_AUTH_SECRET`

The secret signs the session cookies and encrypts the authenticator secret and the recovery codes. If the old value is still in
Railway or in the password manager, put it back and nothing else is needed. If it is really gone:

1. Make a new one (`openssl rand -hex 32`), set `BETTER_AUTH_SECRET` in Railway, keep a copy in the password manager and deploy.
2. Every session ends, and the stored authenticator set-up and recovery codes can no longer be read, so the owner cannot pass the
   second factor. Do not count on a passkey still working.
3. Recreate the owner with steps 1 to 3 under "Lost password, or no recovery codes left". Stays, guests and audit rows are not touched.

## A data key leaked (or a routine rotation)

The data keys protect guest IDs, door PINs, the lockbox code, problem texts, the Beds24 token and the
phone registry. Step 4 re-encrypts existing values with the new key. This preserves the original signing
key and phone subscriptions. If both a database copy and its decryption key were exposed, immediately
begin the exposure procedure under [Reset phone delivery](#reset-phone-delivery). Routine rotation
can keep existing phone pairings.

1. Make a key: `openssl rand -hex 32`. Put it in the password manager.
2. In Railway, add `DATA_KEY_V2` with it. Keep `DATA_KEY_V1` exactly as it is. Deploy and check `/healthz` answers `ok`.
3. Set `DATA_KEY_CURRENT=v2` and deploy. New and rewritten values now use `v2`.
4. Re-encrypt the old values: `railway run --environment <env> pnpm data:re-encrypt --yes`, with `DATABASE_URL` set to the
   Postgres public URL with `?sslmode=no-verify` added (the script refuses it without). It works in batches, prints counts
   only and is safe to run again. Repeat until it reports 0 unreadable values and no `v1` under "Values by key now". It
   also encrypts problem texts written before migration 0014. A `malformed` count there is a stored value that is not
   ciphertext at all (a bug wrote it); the script never prints it, so find the row with `psql` and fix it by hand.
   **Do not remove or change `DATA_KEY_V1` even then.** The start still requires it, the ЕСТИ row hashes come from it (step
   5), and old backups still need it until they expire.
5. The ЕСТИ row hashes use a key derived from `DATA_KEY_V1`, never from the current key, so the rotation changes no hash. If
   `DATA_KEY_V1` is ever to be retired (not before every value that names it is gone), first run
   `DATA_KEY_V1=<v1> pnpm exec tsx scripts/print-row-hash-key.ts --yes`, set the printed value as `ROW_HASH_KEY` (it is a
   secret as strong as the key) and deploy. While `DATA_KEY_V1` is set, any other `ROW_HASH_KEY` stops the app from starting.
6. If the leak included the database, rotate the vendor credentials in use (including Beds24, SwitchBot,
   Telegram and AWS or Resend), sign the owner out everywhere and complete the
   [phone signing key reset](#reset-phone-delivery).

## Renew the Beds24 or the SwitchBot token

An alert titled "Beds24 token refused" or "SwitchBot token refused" says the vendor no longer accepts the token. Until it is
renewed no bookings come in and no links or door codes go out (Beds24), or no door code can be made, changed or checked
(SwitchBot). SwitchBot answers the same way once the day's calls are used up; that passes after midnight UTC, and the log says
`switchbot_quota_exhausted`.

**Beds24.** The refresh token dies after 30 days unused (the 15-minute pull keeps it alive) or when it is revoked.

1. In Beds24, open Settings, Marketplace, API and make an invite code. It is valid for 24 hours. Give it the same scopes as
   before (decision 15: bookings read and write, personal booking data read, properties read) and link the property. Leave the IP
   whitelist empty, because Railway's outgoing address is not fixed.
2. Exchange it for a refresh token: a `GET` to `https://beds24.com/api/v2/authentication/setup` with the invite code in a `code`
   header. The answer holds a `refreshToken`. Keep it out of chats and tickets.
3. Set `BEDS24_REFRESH_TOKEN` in Railway to it and deploy. The alert closes after the next successful pull. If the old token
   leaked, also revoke it in Beds24.

**SwitchBot.** In the SwitchBot app's developer options, copy a new token and secret. Set `SWITCHBOT_TOKEN` and
`SWITCHBOT_SECRET` in Railway (both, or neither) and deploy. The alert closes only after a run in which SwitchBot actually answered.

## Rotate the webhook secret

`BEDS24_WEBHOOK_SECRET` is the value Beds24 sends in the `X-Webhook-Secret` header of every webhook. The app accepts one value at a time.

1. Make a new secret: `openssl rand -hex 32`. Keep a copy in the password manager.
2. Set it in Railway and deploy, and change the header value in Beds24's webhook setting right after.
3. Webhooks that arrive between the two steps are refused (401) and Beds24 retries them. The 15-minute pull reads every changed
   booking anyway, so nothing is lost; the stays are at most 15 minutes late.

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

## Getting here

1. Open **Guides → Getting here → Building and parking**. Choose **Create draft** and then **Add arrival details**.
   To use an existing guide instead, open a shared **Entrance** guide set to **Before check-in**.
2. Enter the street address and a landmark guests can see from the pavement. Supply both English and Bulgarian
   where possible. **Copy address** uses Bulgarian if available so a guest can show it to a local driver.
3. Paste the entrance latitude and longitude in decimal degrees, separated by a comma. Check the actual door
   on both maps in Preview. For drivers, add a separate parking pin when needed, payment details, hours
   and the walk back. Fill in the taxi, public transport and airport routes that apply. Blank routes stay hidden.
4. Save the block. Add steps and photos in walking order. Put a recognisable exterior shot first for the Home
   thumbnail. Keep codes, faces and personal details out of the text and pictures. Preview in both languages.
   Publish when ready. Changes saved to an already published guide are visible immediately.
5. Under **Getting here**, open each apartment and choose **Add door directions**. Explain the lift or stairs
   and the last turn. Add a door photo. Check the apartment floor and preview before publishing. The default
   is **After check-in**, which includes owner-released access. Door codes stay in Access points.

If multiple guides qualify, the first published one in guide order appears for each place. Unpublish a guide
to withdraw it. Existing access point instructions remain visible under their own rules. A guest who opened
the guide online can read its saved steps offline. Opening an external map may need a connection.

## Guest Wi-Fi and problem reports

1. Open **Settings → Guest Wi-Fi** and enter the guest network and password for one apartment.
   Match spaces and capitalization exactly. Use a visible personal WPA/WPA2 network.
2. Select **Preview QR** before or after saving. At the apartment, scan it with another phone and check
   that the phone joins the expected network. Repeat for the other apartment. Keep the code private.
3. After saving, the password field clears. Leave it blank and the network name unchanged to preview
   the saved code at any time. To preview a different network, enter its password. Only **Save Wi-Fi**
   changes the pair guests use. Removing it hides the card on the next online refresh. To invalidate
   credentials already saved by a guest, change the guest network password on the router as well.
4. Guests see their own card on Home after check-in or owner release, through check-out.
   **Wi-Fi trouble?** opens the problem form with Wi-Fi selected once reporting opens on arrival day.
   **Problems → Read the message** shows the guest’s text. **Resolve** closes the alert and updates
   the status the guest sees. The note stays private. A report saved offline needs the app back
   online with a working guest link to reach the owner.

## Guest link delivery

Choose one sender. A Beds24 template sending `GUESTLINK` and direct messages from the app would duplicate
the invitation. Leave `GUEST_LINK_CHAT` off when using a provider template.

For direct chat, use a production credential limited to the intended property. Grant read and write for
`bookings` and `bookings-personal` only. After rotating credentials make sure the cached access token has
also refreshed. Confirm the channel allows the guest domain and review upcoming bookings for earlier messages.
Set `GUEST_LINK_CHAT=on` and `GUEST_MESSAGES=on` in production. Keep staging writes disabled. Set
**Write guest links from** in Settings to the first eligible arrival date in Sofia. This includes earlier
bookings with arrivals on or after that date. An empty date holds new writes.

Check the first eligible booking in its platform thread. The Bulgarian and English invitation has one private
URL. The door code is a later message for supported channels once check-in is complete and the keypad has
confirmed it. Direct and unknown booking sources need manual handover. Do not copy private URLs into logs.
After an uncertain send, compare the booking thread with the current item before sending anything by hand.
For a pause, use Settings. Clearing the date also stops future link writes. Neither action recalls a message.

## Pause door codes or guest messages on purpose

Tick "Pause door codes" (no SwitchBot calls from the jobs: use it for keypad work) or "Pause guest messages in the
booking chat" under Settings, Pauses. The latter holds app-sent codes and direct link messages at the next
run. A separate Beds24 template must be paused in Beds24. The same pauses can be set
with `DOOR_CODES=off` or `GUEST_MESSAGES=off` on the `web` service in Railway and a redeploy; remove the variable (or set
`on`) and redeploy to resume. Either one pauses. The admin header lists what is paused and which switch holds it. A forgotten door-code
pause does not stay silent: while a booked stay checks in within 24 hours, or a code that should be removed still opens a door, an urgent
"Door codes are paused" alert repeats until you acknowledge it (or resume), and it closes when the pause ends. While door codes are
paused, "Revoke now" does not touch the keypad (the code keeps working until door codes are switched back on), and "New door code"
and "Retry" are refused. Only the values `on` and `off` are accepted.

## Expo Host on iPhone

1. Open the production owner's `/admin` page in Safari on iOS 16.4 or newer. Sign in.
2. Tap Share (under More on some versions), then Add to Home Screen. Leave Open as Web App on if shown.
3. Open Expo Host from the Home Screen, sign in if prompted and select More → Notifications.
4. Leave **Alerts and guest activity** selected for alerts, first link opens and guest submissions.
   The other choices are All owner alerts, Urgent only (includes guest reports) and Guest reports only.
   Tap Turn on notifications and allow the request. Each device is independent.
5. Tap Send test to this device. Check Notification Centre, then tap the notification to return to the app.
   Acceptance by the push service cannot confirm display. If needed, check Settings → Notifications → Expo Host
   and Focus settings. Reopen the app after changing permission. Tests are limited to one every 30 seconds.

The app groups new alerts and urgent escalations. Booking imports alone do not trigger a push.
Guest activity opens a seven-day timeline in Sofia time. A link preview can count as a first open.
Completion requires the guest to submit the form. A manual release or owner entry does not count.
The activity page omits older completions where the submitter was inferred. The stay keeps its check-in status.
The urgent reminder for incomplete check-in follows the stay's own arrival time and the urgent lead time
in Settings. It cannot start before the beginning of arrival day in Sofia.
The icon badge counts all open alerts when a push arrives or the signed-in app refreshes. The Alerts tab
marks urgent items. The phone needs a connection to read or change private records.
Use **Turn off on this device** before sharing a device. Signing out leaves the notification preference in place.
Remove old installations under **Other devices**. Up to eight can be paired.

Keep Telegram, email and the external monitor configured. Push is an additional channel. A temporary failure
logs `owner_push_deferred` and retries open alerts and recent activity on the next delivery run. An expired endpoint is removed.
For `owner_push_unreadable`, check the data key ring before making changes. Never log the registry or endpoint.
The first setup generates an encrypted signing key for the admin origin. A registry from another origin is
deliberately inactive. For a permanent change of the owner domain, follow the reset below.

See [Apple's installation guide](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)
and [WebKit's notification and badge support](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/).

### Reset phone delivery

This retires **all** Expo Host devices and the Web Push signing key in one environment. Telegram, email
and the guest app use separate settings. Check the target environment, a current backup, the owner URL,
an independent alert channel and access to the owner's two-step sign-in first.

Use the instructions that match the reason for the reset.

- **Owner domain move.** Confirm the new `BETTER_AUTH_URL` and sign-in on the destination. Wait for old
  web instances to drain. If the change was accidental, restore the previous configuration and keep the
  registry. A guest URL change alone needs no reset. For a decryption error, restore the right key ring.
- **Restoring a backup.** Keep the restored database isolated from all web processes and jobs.
  A snapshot can restore a removed device even on the same origin. Clear the restored registry before
  connecting any instance. Do this for copies used for testing as well.
- **Signing key and subscription exposure.** Stop new enrollments and warn the owner through a trusted
  channel to disregard old pushes. On each reachable installation use **More → Notifications → Turn off
  on this device** while the trusted service is available. If unavailable, already removed remotely or
  disconnection fails, revoke permission and clear the affected web app's registration on the device.
  Preserve unsent work first. Deleting a database row alone cannot invalidate a copied subscription
  at the push service. Treat inaccessible devices as exposed until their subscriptions are deactivated.
  Complete the data key change and session revocation before pairing again.
  See [Push API deactivation](https://www.w3.org/TR/push-api/#subscription-deactivation) and
  [VAPID key replacement](https://www.rfc-editor.org/rfc/rfc8292.html#section-4.2).

1. Prevent concurrent pairing and delivery. Drain every web process using the target before the reset.
2. In the verified target database, delete the encrypted phone registry. Check that the final count is
   zero. If any row remains, keep the target isolated and investigate the storage format without printing
   its contents.

   ```sql
   begin;
   delete from integration_state
    where key = 'owner_push.registry'
      and value_enc is not null and value is null;
   select count(*) as remaining from integration_state where key = 'owner_push.registry';
   commit;
   ```

3. After the recovery checks, restart the service on the verified domain. Open **More → Notifications**
   to generate a fresh signing key. For a domain move, remove the old Home Screen app and install from
   the new domain. Turn on notifications separately on each trusted device to create fresh subscriptions.
   Confirm each with **Send test to this device**. A later domain rollback needs another reset.

## Set up the Telegram and email channels

Production needs at least one alert channel and the monitor URL, or every 5-minute run counts as unclean. Set each pair or group
completely, then deploy, because the variables are read at start.

- **Telegram (urgent alerts):** make a bot with Telegram's BotFather, send the bot a message from the account that should get the
  alerts, and find that chat's id. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
- Email carries every alert. Set `ALERT_EMAIL_FROM` to a verified sender and `ALERT_EMAIL_TO` to the owner's inbox.
  Choose one email provider. For Resend, set `RESEND_API_KEY`. For Amazon SES, leave that key blank, verify the
  domain in the sending region, check DKIM and mailbox eligibility, then configure the three AWS variables below.
- For AWS, use `ALERT_AWS_REGION`, `ALERT_AWS_ACCESS_KEY_ID` and `ALERT_AWS_SECRET_ACCESS_KEY` for a dedicated
  identity. Grant only `ses:SendEmail` on the regional domain identity. Restrict `ses:FromAddress` to the verified
  sender and every `ses:Recipients` value to the owner. Never copy account administration credentials to the app.
  Check the [SES permission examples](https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html).
- Choose one job monitor. For a hosted check, set `HEALTHCHECK_PING_URL` to its private HTTPS address and expect
  a ping every five minutes with a 20-minute grace. For CloudWatch in production, leave the URL blank, set
  `HEALTHCHECK_CLOUDWATCH=on` and allow only `cloudwatch:PutMetricData` for the `CheckInFYI/Production` namespace
  in the configured region. Create an independent alarm on the dimensionless `FiveMinuteJobSuccess` count. Verify
  an actual missing sample window and recovery using a separate test series. Confirm both notifications arrive.
  A configured metric alone cannot notify anyone. Keep all production destinations out of staging.
- Then open Settings and press "Send a test alert". It sends one fixed message through each channel and says sent, failed or not
  set up for each. The admin header lists whatever production still lacks.

## Beds24 Auto Action: the evening before departure

The guest home shows the check-out card on the departure day (decision 167). The evening before, a Beds24 Auto Action can say
the same in the platform chat. Set it up once in Beds24 (Settings, Guest Management, Auto Actions): trigger Departure, 1 day
before, at 18:00; status Confirmed and New; Send Message "Booking API/Smart Email", the same text in the Plain text and HTML
boxes. Put in your own check-out time and steps where the brackets are. The message names no code, asks for nothing and
links nothing, so it fits the platform rules. Beds24 sends each Auto Action once per booking, so a late check-out you agree
later is not in it: the guest page shows the new time.

```text
Утре е денят на напускане. Моля, освободете апартамента до 11:00 ч.
Преди да тръгнете: [затворете прозорците, изключете климатика и осветлението, оставете ключовете на масата и затворете вратата след себе си].
Стъпките са и на страницата на престоя Ви, в раздел „Напускане“.
Късно напускане: попитайте тук и ще Ви кажем дали е възможно.
Благодарим Ви, че отседнахте при нас, и приятен път!

Tomorrow is your check-out day. Please leave the apartment by 11:00.
Before you go: [close the windows, switch off the air conditioning and the lights, leave the keys on the table and pull the door shut behind you].
The steps are also on your stay page, under "Check-out".
Late check-out: ask here and we will tell you if it is possible.
Thank you for staying with us, and have a good journey.
```

## A guest's erasure or access request

Check that the request comes from the guest (through the platform chat, or the email on the booking), and answer within one month.
Note the date of the request and of your answer.

- **Erasure.** On the stay page, "Erase guest data" shows the steps. "Erase guest data now" (type `ERASE`) erases the house-rules
  record and the problem reports' texts and notes at once. During the retention period (two years after check-out, decision 88) it
  keeps only the ID fields the ЕСТИ register duty requires, and the daily purge deletes them when the period ends. After the period
  it erases everything personal. Tell the guest what was erased and why the rest is kept. The action is audited. Beds24 and the
  booking platform keep their own copies (booking, chat with the door code): point the guest to them.
- **Access.** The stay page lists the guests, with names shortened. "Show the register" shows every stored field after a
  confirmation, and each view is audited (`guest_data_viewed`). Copy what the guest is entitled to into your reply by hand.
- **Not possible yet:** a file with everything stored about one guest, and erasing the ЕСТИ-required ID fields before their
  retention ends (the law requires them).

## Change the domain

The guest and admin addresses can be different. Adding an address to Railway leaves the app's settings unchanged.

1. Select the intended environment and add the exact host to `web`. Keep the old host attached. Add both the routing CNAME
   and verification TXT from [Railway](https://docs.railway.com/networking/domains/working-with-domains). For a root domain
   with [Cloudflare flattening](https://developers.cloudflare.com/dns/cname-flattening/), public DNS can return addresses
   instead of a visible CNAME. Keep the verification record.
2. Verify public DNS, then wait for Railway to issue a certificate. Open `https://<host>/` and `https://<host>/healthz`
   with normal certificate checks. Confirm the expected site and a healthy response. Check the original host too.
3. Before changing the guest address, check that each booking channel accepts links to it. In the approved release window,
   set `GUEST_ORIGIN` to the bare HTTPS origin, without a path or trailing slash, and deploy. Keep `BETTER_AUTH_URL` at
   the working admin address. Test a controlled stay, including a form submission and an offline reload on the new host,
   before allowing guest distribution.
4. Links already sent retain their old host. Keep it working while guests rely on those links. A guest opening the new host
   must save a new offline copy there. Replacing a link rotates the token and requires getting the new link to the guest.
   To undo the change, restore the previous guest origin and verify both hosts and any links issued during the change.
5. To move owner sign-in and alert links, verify password and authenticator access first. Put the old bare origin in
   `PREVIOUS_ADMIN_ORIGIN`, set `BETTER_AUTH_URL` to the new origin and deploy. For one branded site, use the same
   value for `BETTER_AUTH_URL` and `GUEST_ORIGIN`. Keep the old host attached for existing emails and bookmarks.
   Open a previously delivered alert and confirm it reaches the matching page on the new host after sign-in.
   In **Security**, add a passkey on the new host within ten minutes of sign-in. Check sign-in with it on a second tab
   or in a private window. A passkey saved for the old host cannot sign in on the new one.
   The app uses the current host for valid stored alert links on first sends and repeats. It leaves the original
   records intact. Keep `PREVIOUS_ADMIN_ORIGIN` while those alerts or old links are in use. To roll back, swap
   the two owner origins and deploy. The guest origin is independent.
   Once the owner domain move is final, [reset phone delivery](#reset-phone-delivery)
   before trying to pair on the changed origin.
6. If moving the webhook, update Beds24 to `https://<host>/webhooks/beds24` and verify a controlled booking update.
   A sending domain verified in Resend is separate. Change `ALERT_EMAIL_FROM` only if the sending domain changes.

## Before deploying a migration with new database rules

Migrations that add constraints (0010 did) add them `NOT VALID`, which lets the deploy through but locks any old row that
breaks a rule from being updated at all. So, before the deploy, against production and then staging:

```sh
psql "$DATABASE_URL" -f scripts/check-constraints.sql
```

No rows means all is well. Every row listed (rule, table, row id; no personal data) must be fixed first, with one
exception below. A `stay_override_on_booked_day` row is a stay whose time override sits on another day than the booked
one: open the stay, check the time under the side the form flags and save the times again, or press "Back to the usual
times". Cancelled and purged stays are not listed. A listed stay that is already over and whose guests are already
reported to ЕСТИ can be left as it is: its door window is past and its dates are already sent. Run the script once
after the deploy that brings this check, too, even without a migration. Afterwards, run
`ALTER TABLE <table> VALIDATE CONSTRAINT <rule>;` for each CHECK to check the old rows too; it does not block writes.
A migration that drops, renames or tightens something needs the two-step (expand, then contract) approach in
[architecture.md, section 8](architecture.md#8-environments-secrets-ci).

## Restore from a Railway backup

Backups of the Postgres service are on in production. A restore replaces the data with the backup's: everything since the
backup is lost (stays, guests, check-ins, alerts), so decide first, and prefer restoring into a copy to look at it.

1. Keep the restored database disconnected from all web processes and scheduled jobs. Prefer restoring
   into an isolated copy. If restoring in place, stop every connected instance and prevent automatic
   restarts first. In Railway select the intended Postgres service, environment and backup.
2. Verify the restored database and its data key ring. Before connecting any web process, perform the
   database step of [Reset phone delivery](#reset-phone-delivery) and revoke restored sessions.
   Verify the restored owner and passkeys are still trusted. Resolve any revoked credentials that
   the backup brought back before resuming service.
3. Connect the verified target and deploy `web` so pre-deploy runs outstanding migrations. Check
   `/healthz`, sign in, and pair each trusted phone again. Check delivery on each device.
4. The next pull reads Beds24 again and the reconciler compares the keypads with the grants. Check
   the admin header and alerts after the first five-minute run. Door codes made after the backup exist
   on the keypads without a row. The daily cleanup removes only codes with this environment's prefix.
   If a guest name cannot be read, verify the keys for the restored data.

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
