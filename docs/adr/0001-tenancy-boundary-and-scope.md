# 0001. Tenancy boundary and scope resolution

Status: Accepted 2026-12-09. Build: not now. Trigger: the first host outside the owner's own apartments.

## Context

Today the app serves one owner with two apartments. There is no organization, tenant or role anywhere in the schema
(decision 2), and that is right for now. If other hosts are ever to use the app, every row must belong to someone, and a
mistake in "whose row is this" would show one host another host's guests, which is the worst failure a product like this
can have.

Three facts of the current code shape the answer:

- The app and its migrations share one `DATABASE_URL`, very likely a superuser. Postgres row-level security does nothing
  for a superuser or the table owner, so turning it on under the current credentials would silently protect nothing.
- The database pool has 10 connections. A tenant setting held for the life of a connection (a session-level setting)
  across a vendor call would starve the pool, and a connection returned to the pool with a tenant still set could serve the
  next request under the wrong tenant.
- Some work is deferred with a closure (`StartLater`, ADR 0002). A closure that captured one tenant could run later under
  another.

## Decision

1. **One shared schema with a `tenant_id` column** on every tenant-owned table. Not a schema per tenant and not a
   database per tenant: one database keeps migrations, jobs and backups as simple as they are.
2. **The tenant is bound per transaction, not per session.** The database handle the code uses (`AppDb`) becomes a
   stateless, tenant-bound handle: every transaction starts by setting the tenant with `set_config('app.tenant_id', <id>,
   true)` (the `true` makes the setting local to the transaction, so it vanishes at commit or rollback). It is never held
   across a vendor call. If resetting fails, the connection is destroyed, not returned to the pool.
3. **Forced row-level security is the backstop**, with a policy on `tenant_id = current_setting('app.tenant_id')`, enabled
   with `FORCE ROW LEVEL SECURITY` and applied under a **separate, non-owner, non-superuser role** that the app connects
   as. Migrations keep running as the owner role. The code's own `tenant_id` filters are the first line; RLS catches the
   filter that was forgotten.
4. **The tenant and the actor are resolved only at the four edges**, and nowhere below them:
   - the admin middleware (the signed-in user's tenant, checked against membership, ADR 0004);
   - the guest link token (the tenant is whatever the token's stay belongs to);
   - the webhook connection (which tenant's Beds24 connection the secret belongs to);
   - the job dispatcher (each job run is dispatched for one tenant).
   Flows, modules and repos receive the tenant in `AppServices` (ADR 0005) and never look it up.

## Consequences

- The work is large and cross-cutting (a column and a policy on every table, a second database role, a different handle),
  so it is deliberately not started. Adding `tenant_id` early would put a column in every query and test with no reader.
- The current structure already helps: all server code reaches the database through `AppDb`, and the four edges exist as
  distinct files (the server function files, the webhook route, the Nitro plugin and its schedules).
- Until then, the rule for new code is: do not add a place that reads a tenant, an organization or a "current user"
  below the edges.
- Needs first, when the trigger comes: the separate database role and a migration path that works under it; a test that
  proves a row of tenant A is invisible to tenant B through every repo; and the decision in ADR 0002 so deferred work
  carries its tenant.
- Also needs first: the global singletons that a `tenant_id` column and row-level security will not cover, because they are
  not rows of one tenant:
  - the **settings key** is the primary key of the `settings` table, so two tenants cannot hold the same key;
  - **`job_lease`** has one row per job name, and the scheduler runs each job once for the whole app (ADR 0006 plans a
    sequential per-tenant loop under the existing lease);
  - the **`integration_state` keys** (the Beds24 access token and pull cursor, the SwitchBot call count and clean-up time,
    the pull's first-failure time, the last-success marks) are one per app and are registered in
    `src/platform/state/keys.ts`; they become per-tenant keys, or per-connection rows (ADR 0006);
  - the **advisory locks** with a global name: `registration.plan` (the ЕСТИ plan), the guide slug lock, and the house-rules lock
    (`checkin.house_rules`) and the settings form lock (`settings_form_save`). A global lock makes tenants wait for each other; it does not leak data, so it needs a
    tenant in its name, not row-level security. The per-stay locks (`check_in:<stay>`, `problem_report:<stay>`, the stay's link
    lock) are already scoped by a stay id;
  - the **global unique rules**: `apartment.code`, `apartment.beds24_room_id`, `stay.beds24_booking_id`, `guide.slug`,
    `access_grant.provider_key_name` and the alert's one-open-per-dedupe-key index must become unique per tenant;
  - the **in-memory rate limiters** (failed guest-link lookups, the owner sign-in, the test alert) count per process and per
    client address, not per tenant (ADR 0006 moves them to Postgres);
  - the **process-wide container** (`getServices()` builds the adapters once, from one set of environment variables), which
    ADR 0005 turns into services built per request or job run at the edges.
- **One container is assumed today.** The scheduled jobs run inside the web process, protected by a Postgres lease, so a
  second replica would not run a job twice; and the rate limiters count in memory, so each replica would allow the full
  number of tries (two containers overlap for a minute at every deploy, which allows up to twice the limit and was accepted,
  decision 121). More than one replica, or a separate worker, means moving the limiters to Postgres first.
