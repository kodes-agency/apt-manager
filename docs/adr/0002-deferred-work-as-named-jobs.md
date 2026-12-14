# 0002. Deferred work as named, serialisable jobs

Status: Accepted 2026-12-09. Build: not now. Trigger: a separate worker service, retries that must survive a restart, or
the first outside host (ADR 0001).

## Context

Some work is started after a request has answered: after a guest saves a check-in, the app starts the door-code reconcile
and the alert delivery at once instead of waiting for the next 5-minute run. Today that is `StartLater`
(`src/flows/scheduled/run-now.ts`): a function that takes a closure and runs it on the next turn of the event loop, or after a
delay. The closure carries whatever it captured (services, a stay id) and is lost if the process stops, which is fine
because the 5-minute job does the same work anyway ("converge, don't chain").

A closure cannot be stored, retried, routed to another process, or tied to a tenant. If the app ever moves its jobs to a
queue such as pg-boss (jobs in the same Postgres, run by a worker), every place that starts deferred work has to be
rewritten from a closure to a message. There are only a few such places today: the three guest work files that take a
`StartLater` (check-in, access and problem reports) and the two run-now helpers that start themselves again
(`reconcileAfterCheckIn` and `deliverAlertsNow`).

## Decision

1. Deferred work becomes a **named, serialisable job**: `StartLater` changes from taking a closure to taking
   `{ kind, payload }`, where `kind` is one of a fixed list of job names and `payload` is plain data (ids, never
   secrets or personal data). A registry maps each kind to the function that runs it. Today the registry runs it in the
   same process on the next turn, exactly as now; later it is `boss.send(kind, payload)` and nothing else changes.
2. The payload carries what the job needs to find its tenant (ADR 0001) and nothing a flow can look up.
3. **Not now.** Today's closure stays. Changing the type touches the three guest work files and the run-now helpers. The
   change is done when those files are next free, or when a worker is needed, whichever comes first.

## Consequences

- Until then, no new caller of `StartLater` should capture anything beyond ids, so that the later change is mechanical.
- The scheduled jobs (`every-5-minutes`, `pull-bookings`, `daily-checks`) already have names and a lease, and need no change.
- Moving to a queue is then a change in one place, with retries, backoff and per-tenant fairness to be designed on top.
  It is not a reason to add a queue now: one replica, three schedules and a Postgres lease are enough.
