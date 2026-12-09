# 0004. Auth and tenant selection

Status: Accepted 2026-12-09. Build: not now. Trigger: the first host outside the owner's own apartments.

## Context

Today there is one owner account. Sign-up is closed and the database refuses a second user. The owner signs in with a
passkey, or with a password plus an authenticator code (or a recovery code), on one host name. Passkeys are bound to the
host name, so a new domain means registering the passkey again. Every admin server function checks the session and the
second factor itself (`adminAuth`), because server functions live under `/_serverFn/*` and not under `/admin`.

If other hosts use the app, three questions need an answer in advance, because the wrong answer is hard to undo: which
domain admins sign in on, how strong their sign-in must be, and how the app knows which tenant an admin request is about.
A library feature points to a tempting wrong answer for the last one: Better Auth's organization plugin keeps an
"active organization" on the session. A session is shared by every tab of the browser, so an admin with two tenants open in two
tabs would have the second tab act on the first tab's tenant.

## Decision

1. **One admin domain for everyone.** Hosts do not get their own admin host names, so a passkey made once keeps working. (Guest
   links may later get a custom domain per host; admins do not.)
2. **A platform-wide rule: every admin user signs in with a passkey, or with a password and an authenticator code.** No
   tenant can switch the second factor off. The testing switch `OWNER_SECOND_FACTOR=off` stays a staging-only environment
   switch and is refused in production.
3. **The tenant is in the admin URL** (for example `/admin/<tenant>/...`) and is **checked against the signed-in user's
   membership on every request**, in the admin middleware. It is never taken from the session's `activeOrganizationId`,
   which is per session and not per tab.
4. **The guest tenant comes only from the token.** A guest link resolves to a stay, and the stay belongs to one tenant.
   Nothing in the guest request (host, header, parameter) may say otherwise.
5. Webhooks and jobs resolve their tenant at their own edge, as ADR 0001 says.

## Consequences

- Nothing changes today. The one-owner rules (closed sign-up, the single-owner index) stay until there is a tenant model
  to replace them.
- When the trigger comes, the admin routes move under a tenant segment, the admin middleware gets a membership check,
  and the guard tests that prove every server function is guarded gain a "wrong tenant is refused" case.
- A tenant-aware sign-in does not need the organization plugin's session state; a membership table and the URL are enough.
