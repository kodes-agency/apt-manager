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
