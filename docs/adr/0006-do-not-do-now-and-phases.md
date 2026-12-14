# 0006. What not to do now, and the phases for the rest

Status: Accepted 2026-12-09. Build: not now.

## Context

The owner plans to turn the app into a paid product for other hosts one day, but v1 is two apartments, run by one
person, on one service. The risk is not only building too little; it is building the multi-tenant machinery years too
early, paying for it in every query, test and change, and then finding that the first real customer needed something
else. This record is the list of what is deliberately not done, and the order and triggers for what is done later.

## Decision

**Do not do now:**

- `tenant_id` columns, row-level security, the Better Auth organization plugin or connection tables (ADR 0001, 0004).
- A `ctx` parameter on every flow (ADR 0005).
- A fan-out of cron jobs per tenant, per-tenant leases, or a job queue such as pg-boss (ADR 0002).
- Per-tenant data keys (ADR 0003).
- Renaming the Beds24-flavoured columns and types.
- A monorepo. The layer and door rules are enforced by tooling, which gives the same boundaries for free. Split only when
  there is a second deployable (a jobs worker, or a guest app on customer domains that must ship no admin code), adapters
  released on their own schedule, a second team, or a public SDK.

**Phases and their triggers.** Each phase starts only when its trigger is true.

1. **Foundation hardening.** Trigger: v1 is stable and the product is committed. The records in this folder are accepted.
   Normalise the Beds24 status, channel and no-show in the adapter. Route a door code to its provider by the access
   point's `provider` field. Key ring and pinned hash key (done). A legal answer on SwitchBot's personal-use terms and a
   second lock vendor chosen.
2. **Multi-property, single owner.** Trigger: a third unit. A `property` table with time zone, country and locale. Units
   created in the admin, with an external reference for each. Loosen the apartment-code pattern, which today accepts only
   `A` and two digits. Guides attached to a property or a unit.
3. **Multi-tenant beta, at most five hosts, invite-only.** Trigger: the first outside host. `tenant_id` with forced
   row-level security under its own database role (ADR 0001); organizations with the tenant in the URL (ADR 0004);
   an integration-connection table with encrypted credentials; per-connection webhooks, onboarding and per-tenant alert
   recipients; jobs as a sequential per-tenant loop with a `try/catch` per tenant, under the existing lease; rate limiters
   in Postgres instead of memory; the second lock vendor live; a data-processing agreement, a sub-processor list and
   per-tenant export and deletion.
4. **Commercial.** Triggers, any of: a job tick longer than half its interval, skips because a lease overran, a second
   replica, a need for retries, or paid plans. A job queue (pg-boss in the same Postgres) on a worker service; billing;
   cleaner and co-host roles with redacted read models; a reservation-source port with string external ids and
   capabilities, then a second property-management system; a registration scheme per country; per-tenant locales and local
   time by zone; custom guest domains; separate hosts for the guest and admin surfaces.

## Consequences

- The cost of waiting is that phase 3 is a large piece of work when it comes. The cost of not waiting is a tenant column in
  every query and test of a product that has one customer.
- Work done meanwhile should keep the doors open without building anything: no new reader of a "current user" below the
  edges, no new closure-based deferred work that captures more than ids, no new constants for time zone or country.
- Revisit this list when a trigger fires, or when a decision above is questioned.
