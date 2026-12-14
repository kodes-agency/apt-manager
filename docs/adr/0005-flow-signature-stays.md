# 0005. The flow signature stays

Status: Accepted 2026-12-09. Build: not now. One cheap step is described below and can be done at any time.

## Context

A flow is the use case that spans modules: `applyBooking`, `submitCheckIn`, `reconcileAccess` and the rest (about fifty
files in `src/flows/`). A flow is a function of `(input, deps)`: the parsed input and a narrow `XDeps` interface that names
only what that flow uses (the database handle, the adapters, the clock, some settings). The edge builds the deps from
`AppServices` (the database, the adapters, the clock, the settings that are checked at start): a server `-work` file, a
scheduled job or the webhook. Only those edge-level runners, such as the webhook flow and the job runners, take `AppServices`
themselves. Flows are tested with fakes and an injected clock, and that is the main reason the code is easy to test.

When tenants arrive (ADR 0001), the temptation is to add a `ctx` parameter with the tenant and the actor to every
flow. That is a large, mechanical, error-prone change that touches every call site and every test, and most
flows would never read most of it.

Two more facts matter. Audit rows record an actor today as `owner`, `guest` or `system`. And the time zone is a constant
(`Europe/Sofia`, in `src/shared/sofia-time.ts`), which is right for apartments in Sofia and wrong for any other city.

## Decision

1. **The flow signature stays.** The tenant goes into `AppServices`, and with it into the tenant-bound database handle
   (`AppDb`, ADR 0001) that the edge puts in each flow's deps. The services are built per request or per job run at the
   edges, so a flow reads its tenant from the deps it already has, and no flow gets a new parameter. A narrow `XDeps` does
   not get in the way: the handle it holds is already bound.
2. **The actor is passed only where audit rows are written.** A flow that writes an audit row says who did it; a flow that
   does not, does not take an actor.
3. **The time zone is data on the property**, not a constant: a `property` row has a `time_zone` (and country and locale),
   and the functions in `sofia-time.ts` become functions of a zone. Until a second property in another zone exists, the
   constant stays.
4. **One cheap step now, optional:** `adminAuth` puts the services into the middleware context, and server functions read
   them there instead of calling `getServices()` in each one (about sixty places). It changes no behaviour and makes the
   later change, building the services per tenant, a change in one place.

## Consequences

- Adding multi-tenancy does not touch the flows' signatures or their tests.
- The risk to watch is a flow that reads something global (a module-level cache, a constant) that should be per tenant; the
  rule that only the edges build services, and the import rules that enforce it, are what keep that list short.
