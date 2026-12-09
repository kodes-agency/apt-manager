# 0003. Data-key policy

Status: Accepted 2026-12-09. Build: the key ring and the pinned row-hash key are built (decision 136); per-tenant keys and
re-encryption are not now.

## Context

Guest identity data, door PINs, the lockbox code and the Beds24 token are encrypted in the application with AES-256-GCM
before they reach Postgres. Each stored value is `v<n>.<iv>.<ciphertext>` and is bound to its table, column and row id, so
it cannot be moved. Until 2026-12-09 there was one key, `DATA_KEY_V1`: losing it made every stored ID unreadable, and a
leak could not be answered without making the data unreadable too.

A second key has a trap: the ЕСТИ registration rows carry a hash (`row_hash`) of what was exported, so that a later change
can be told from "nothing changed". The hash key was derived from the data key. A hash cannot be re-made once the guest's
data is purged, so a hash key that changed with the data key would make every old row look changed and send false
corrections to ЕСТИ.

If the app is ever offered to other hosts, someone will ask for a key per customer ("crypto-shredding": delete the key,
the data is gone).

## Decision

1. **A versioned key ring.** `DATA_KEY_V1` stays required. `DATA_KEY_V2`…`V9` add keys; `DATA_KEY_CURRENT` (default
   `v1`) names the key that encrypts new values. Every value names its own key, so old values stay readable. A current key
   that is not set stops the app from starting.
2. **A pinned row-hash key.** The hash key is derived from `DATA_KEY_V1` and never from the current key, so a rotation
   changes no hash. `ROW_HASH_KEY` may pin it to a stored value, which is what would let `DATA_KEY_V1` be retired one day;
   while `DATA_KEY_V1` is set, a pin that differs from the derived value stops the start, and `scripts/print-row-hash-key.ts
   --yes` prints the value to pin.
3. **No per-tenant data keys without a key-management service.** A key per tenant stored beside the data it protects
   adds nothing: a database backup holds both the ciphertext and the wrapped keys, so deleting a key in the live
   database would not make the data in the backups unreadable. A real key per tenant needs keys held outside the
   database in a managed service, and that is a project of its own.
4. **No re-encryption yet.** A value is re-encrypted with the current key only when its row is written again. Retiring a
   key needs a script that rewrites every column that holds encrypted values, and a registry of those columns; both are
   needed before the first rotation is meant to remove a key, and not before.

## Consequences

- A leaked key can be answered for new data at once, but old values still name the old key and stay encrypted with it
  until they are rewritten or purged by retention (the runbook says so).
- Every key that has values must stay set. Removing one early makes those values unreadable, and the unreadable-names alert
  (decision 147) is how that shows.
- If tenants ever need isolation of their data from each other, the answer is the row-level security of ADR 0001, not a key.
