// Zod 4 probes `new Function('')` when a schema is built, to decide whether it may compile its parsers. The page's
// Content-Security-Policy has no 'unsafe-eval', so the probe is reported as a violation on every page whose bundle
// holds a validator (each server function's `.validator(...)` does). Turning the compiler off skips the probe;
// parsing gives the same results. It must run before any module builds a schema, so it is the first import of both
// files Start's client entry evaluates first: src/start.ts, then src/router.tsx (test/e2e/zod-csp.e2e.test.ts).
import { z } from 'zod'

z.config({ jitless: true })
