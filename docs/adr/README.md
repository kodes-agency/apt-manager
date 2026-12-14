# Architecture decision records

These records hold the decisions about how apt-manager could grow from one owner's two apartments into a product for
other hosts. **None of them is built.** They are written now, while the shape of the code is fresh, so that the work
done in the meantime does not close a door and so that the later work starts from a decision instead of a debate.
The everyday decision log, with one row per decision, is [../decisions.md](../decisions.md); the code's rules are in
[../architecture.md](../architecture.md).

Each record has the same parts: Context (what is true today and why it matters), Decision, Consequences, Status and
Build (whether anything is built now, or what has to happen first).

| # | Record | Build |
|---|---|---|
| [0001](0001-tenancy-boundary-and-scope.md) | Tenancy boundary and scope resolution: shared schema, a tenant-bound database handle, forced row-level security, resolution only at the four edges | Not now. Trigger: the first outside host |
| [0002](0002-deferred-work-as-named-jobs.md) | Deferred work as named, serialisable jobs | Not now. Trigger: a worker service or retries are needed |
| [0003](0003-data-key-policy.md) | Data-key policy: a versioned key ring, a pinned row-hash key, no per-tenant keys without a key-management service | Key ring built; the rest not now |
| [0004](0004-auth-and-tenant-selection.md) | Auth and tenant selection: one admin domain, a second factor for every admin, the tenant in the admin URL, the guest tenant only from the token | Not now. Trigger: the first outside host |
| [0005](0005-flow-signature-stays.md) | The flow signature stays: the tenant in `AppServices`, the actor only where audit rows are written, the time zone as property data | Not now. A small step is cheap |
| [0006](0006-do-not-do-now-and-phases.md) | What not to do now, and the phases and triggers for the rest | Not now |

New records get the next number and are added here. A record is not edited once accepted: a changed decision gets a new
record that says which one it replaces.
