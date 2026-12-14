// Zod 4 probes `new Function('')` when a schema is built, to decide whether it may compile its parsers. The page's
// Content-Security-Policy has no 'unsafe-eval', so the probe is reported as a violation on every page whose bundle
// builds a schema (the routes' `validateSearch`; the browser build leaves server-function validators out, and on the
// server every `.validator(...)` builds one). Turning the compiler off skips the probe;
// parsing gives the same results. It must run before any module builds a schema, so it is the first import of both
// files Start's client entry evaluates first: src/start.ts, then src/router.tsx (test/e2e/zod-csp.e2e.test.ts).
// From zod/mini: the setting lives in zod's core, which full zod shares, so it applies to both, and the browser
// bundle does not need full zod for it.
import * as z from 'zod/mini'

z.config({ jitless: true })
