// Import rules from docs/architecture.md section 6. Run with `pnpm lint:deps`.
// Layers, top to bottom: routes -> flows -> modules (index.ts or index.server.ts only) -> platform, shared.
// integrations/ implement module ports and sit beside flows. Each rule says why it exists.

const BROWSER_ONLY_PACKAGES = '(^|/node_modules/)(tesseract\\.js|mrz)(/|$)'

// Tests and their helpers may reach anything (fakes, internals, the container) to set up a case. Nothing ships them:
// the build follows imports from the routes and the Nitro plugin, and no app file imports a test file.
const TEST_FILES = ['\\.test\\.tsx?$', '\\.test-support\\.tsx?$']

// The edges of the app: the files the framework or the process calls first. Only they build or fetch the composition
// root (src/container.ts); everything below takes its services as an argument, so tests hand in fakes.
//   - the server function files in src/server/, named in SERVER_FN_FILES (not their *-work.ts halves, which take
//     services as arguments, and not the plain helpers beside them, which take services as arguments too);
//   - the server-only routes: the Beds24 webhook, the auth API and the health check;
//   - the Nitro plugin that starts the scheduled jobs.
// The list is explicit so a new file in src/server/ is not an edge, and not open to pages, until someone adds it here
// on purpose: the rules below fail closed for a new helper. A new server function file that imports the container
// or is imported by a page fails the check and names this list.
const SERVER_FN_FILES = [
  'admin/(access-points|alerts|apartments|esti|guides|layout|owner-push|owner-status|problems|settings|stay-actions|stays|test-alert)',
  'guest/(access|check-in|guides|home|problems|shell)',
]
const SERVER_FN_FILE = `^src/server/(${SERVER_FN_FILES.join('|')})\\.ts$`
const CONTAINER_EDGES = [
  SERVER_FN_FILE,
  '^src/routes/(webhooks|api)/',
  '^src/routes/healthz\\.ts$',
  '^src/flows/scheduled/nitro-plugin\\.ts$',
]

// A module has two doors. index.ts is pure: types, code lists, rules and ports, safe to load in the browser.
// index.server.ts holds the repo queries and anything else that touches the database; Start's import protection
// refuses any `*.server.*` file in the browser build.
const MODULE_DOOR = '^src/modules/[^/]+/index(\\.server)?\\.ts$'
// The server side of a module: its tables, its queries, its server door, and the few helpers beside them that touch
// the database (apartments, ignored bookings, the access-point admin) or draw random numbers with node:crypto (the
// PIN source). Everything else in a module is pure: the door, model/, and the ports the door re-exports
// (stays/booking-source.ts, alerts/notifier.ts, access/provider.ts, access/guest-messenger.ts,
// registration/channel.ts) and the mrz scanner files. Listing the server side, not the pure side, means a new port
// file is checked from the day it is added.
const MODULE_SERVER_NAMES =
  '(schema|repo(-writes)?|index\\.server|apartments|ignored-bookings|point-admin|pin-random)'
const MODULE_SERVER_FILES = `^src/modules/[^/]+/${MODULE_SERVER_NAMES}\\.ts$`
const PURE_MODULE_FILES = `^src/modules/[^/]+/(?!${MODULE_SERVER_NAMES}\\.ts$).+\\.tsx?$`
// The files in flows/ and server/ that still write SQL themselves. They are read models that join across modules
// (the upcoming-stays list, the problem and alert admin reads, the scorecard) or one-off statements, and they predate
// the rule drizzle-orm-only-in-the-data-layer. Each stays until it is next changed; then its query moves into the
// module that owns the table, and the file leaves this list. A new file may not join it.
const SQL_IN_FLOWS_AND_SERVER = [
  // One SQL query for the whole stays list, with correlated sub-selects over many modules' tables.
  '^src/flows/list-upcoming-stays\\.ts$',
  // The owner's problem-report list and resolve, with its alert closed in the same transaction.
  '^src/flows/problem-admin\\.ts$',
  // Closing event alerts: updates the alert table and reads the stay's dates.
  '^src/flows/resolve-alert\\.ts$',
  // The SQL form of the ЕСТИ "due today" rule, which the stays list query embeds.
  '^src/flows/esti-due-rule\\.ts$',
  // The monthly v1 scorecard: aggregate queries across stays, guests, registrations and alerts.
  '^src/flows/v1-scorecard\\.ts$',
  // Finds the stays past departure that saw the lockbox code, to raise the change-the-code alert.
  '^src/flows/lockbox-change-alerts\\.ts$',
  // The daily purge: updates and deletes by a cut-off date across the check-in and registration tables.
  '^src/flows/purge-expired\\.ts$',
  // Counts the stored Beds24 webhook events for the stay list page.
  '^src/server/admin/stays-work\\.ts$',
  // The health check is not business code: it asks the database one question.
  '^src/server/health-work\\.ts$',
]
// The data layer outside the modules: files that own a table no module owns, or build the database client.
const DATA_LAYER_OUTSIDE_MODULES = [
  // The client, the shared column types, the Better Auth tables and the re-encrypt column list.
  '^src/platform/db/',
  // Better Auth's set-up, which counts the owner accounts, and the owner account the create-owner script writes.
  '^src/platform/auth/(auth|create-owner)\\.ts$',
  // The job lease table: one row per scheduled job, taken with a conditional update.
  '^src/platform/jobs/lease\\.ts$',
  // The integration_state key-value table.
  '^src/platform/state/integration-state\\.ts$',
  // The Beds24 access token, read and written in integration_state.
  '^src/integrations/beds24/postgres-token-store\\.ts$',
]
const SERVER_CODE = [
  MODULE_SERVER_FILES,
  '\\.server\\.ts$',
  '^src/platform/db/',
  '(^|/)node_modules/(drizzle-orm|pg|pg-[^/]+)/',
]
// Node's built-in modules (node:crypto, node:fs, ...) exist only on the server. In the browser build Vite replaces
// them with an empty stub and only warns, so a page that loads one breaks when it runs, not when it builds. Bare
// names (`crypto`) and `node:` names both count; dependency-cruiser reports either as the bare name.
const NODE_BUILTINS = `^(node:)?(${require('node:module')
  .builtinModules.map((name) => name.replace(/^node:/, ''))
  .join('|')})$`
// The one pure file that uses a built-in on purpose: the registration row hash is an HMAC from node:crypto. The
// registration door says so in its header and is for server code and tests only; no page imports it.
const PURE_FILES_ALLOWED_A_BUILTIN =
  '^src/modules/registration/model/row-hash\\.ts$'
// The doors that reach a built-in on purpose, and so are for server code and tests only (each says so in its
// header, and the rule pages-not-to-module-server-doors keeps pages out): registration through the row hash,
// guest-links through the link token, which is drawn and hashed with node:crypto (platform/crypto/tokens.ts).
const DOORS_ALLOWED_A_BUILTIN =
  '^src/modules/(registration|guest-links)/index\\.ts$'

// Server-only routes: no page code, never in the browser bundle.
const SERVER_ROUTES = [
  '^src/routes/(webhooks|api)/',
  '^src/routes/healthz\\.ts$',
]

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        'Two files that import each other (even through a third) cannot be understood, tested or loaded one ' +
        'at a time, and they cause "undefined at import" bugs. Break the cycle by moving the shared part out.',
      from: {},
      to: { circular: true },
    },

    // --- Module encapsulation -------------------------------------------------------------------------------
    {
      name: 'modules-only-through-their-doors',
      severity: 'error',
      comment:
        'Code outside src/modules/<x>/ may import only the two doors of the module: index.ts (pure rules, types, ' +
        'lists and ports) and index.server.ts (repo queries). Everything else inside is free to change without ' +
        'touching the rest of the app.',
      from: { pathNot: '^src/modules/' },
      to: { path: '^src/modules/[^/]+/', pathNot: MODULE_DOOR },
    },
    {
      name: 'modules-not-into-other-modules-internals',
      severity: 'error',
      comment:
        'A module that needs another module goes through that module doors, same as everyone else. Inside ' +
        'its own folder it may import anything. (A module schema.ts has the one exception below.)',
      from: { path: '^src/modules/([^/]+)/(?!schema\\.ts$)' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: ['^src/modules/$1/', MODULE_DOOR],
      },
    },
    {
      name: 'module-schema-only-to-foreign-schema',
      severity: 'error',
      comment:
        'The agreed exception: a module schema.ts may import another module schema.ts, because a foreign key ' +
        'needs the other table. Nothing else inside another module is open to it.',
      from: { path: '^src/modules/([^/]+)/schema\\.ts$' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: [
          '^src/modules/$1/',
          MODULE_DOOR,
          '^src/modules/[^/]+/schema\\.ts$',
        ],
      },
    },

    {
      name: 'pure-module-files-not-to-server-code',
      severity: 'error',
      comment:
        'Every module file outside MODULE_SERVER_FILES (index.ts, model/, the ports the door re-exports) is the ' +
        'pure door: rules, types and interfaces a page may load too. They may not import a schema.ts, a repo, a ' +
        'server helper, a *.server.ts file, the database client or Drizzle, or the pure door would drag the ' +
        'database into whatever imports it.',
      from: { path: PURE_MODULE_FILES, pathNot: TEST_FILES },
      to: { path: SERVER_CODE },
    },
    {
      name: 'pure-module-files-not-to-node-builtins',
      severity: 'error',
      comment:
        'A pure module file may load in the browser, where Node built-ins (node:crypto, node:fs, ...) do not exist: ' +
        'Vite stubs them with a warning and the page breaks when it runs. Server-only work that needs one goes in ' +
        'a server helper beside the repo (access/pin-random.ts draws PINs with node:crypto). The registration row ' +
        'hash is the one listed exception (PURE_FILES_ALLOWED_A_BUILTIN).',
      from: {
        path: PURE_MODULE_FILES,
        pathNot: [PURE_FILES_ALLOWED_A_BUILTIN, ...TEST_FILES],
      },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'pure-door-stays-pure',
      severity: 'error',
      comment:
        'Proves the pure door is pure all the way down: nothing it imports, directly or through other files and ' +
        'modules, is a schema, a repo, a *.server.ts file, the database client or Drizzle.',
      from: { path: '^src/modules/[^/]+/index\\.ts$' },
      to: { path: SERVER_CODE, reachable: true },
    },
    {
      name: 'pure-door-loads-no-node-builtins',
      severity: 'error',
      comment:
        'The same check for Node built-ins, which do not exist in the browser. The doors in ' +
        'DOORS_ALLOWED_A_BUILTIN are the exceptions: they use node:crypto on purpose and are for server code and ' +
        'tests only.',
      from: {
        path: '^src/modules/[^/]+/index\\.ts$',
        pathNot: DOORS_ALLOWED_A_BUILTIN,
      },
      to: { path: NODE_BUILTINS, reachable: true },
    },
    {
      name: 'pages-not-to-module-server-doors',
      severity: 'error',
      comment:
        'Pages (routes/, ui/, pwa/) take rules and types from a module index.ts and data from the server ' +
        'functions, never from a module index.server.ts. Start import protection refuses the file in the client ' +
        'build anyway; this names the mistake before the build does. The doors in DOORS_ALLOWED_A_BUILTIN count as ' +
        'server doors here: they reach node:crypto, which does not exist in the browser.',
      from: {
        path: '^src/(routes|ui|pwa)/',
        pathNot: [...SERVER_ROUTES, ...TEST_FILES],
      },
      to: {
        path: [
          '^src/modules/[^/]+/index\\.server\\.ts$',
          DOORS_ALLOWED_A_BUILTIN,
        ],
      },
    },

    // --- Layers ---------------------------------------------------------------------------------------------
    {
      name: 'platform-is-below-the-business-code',
      severity: 'error',
      comment:
        'platform/ is plumbing (database, auth, logging, jobs) with no business rules. If it imported modules, ' +
        'flows, routes or integrations, the lowest layer would depend on the highest and every change would ripple.',
      from: { path: '^src/platform/' },
      to: { path: '^src/(modules|flows|routes|integrations)/' },
    },
    {
      name: 'shared-imports-nothing-from-src-outside-shared',
      severity: 'error',
      comment:
        'shared/ holds pure helpers (Result, ids, Sofia time). They stay pure and reusable, also in the browser, ' +
        'only if they depend on nothing else in the app.',
      from: { path: '^src/shared/' },
      to: { path: '^src/', pathNot: '^src/shared/' },
    },
    {
      name: 'ui-is-presentation-only',
      comment:
        'ui/ is the design system: components, tokens, i18n helpers. It renders what routes give it and may use ' +
        'shared/ (pure helpers such as Sofia time). Reaching into data, auth or business code would tie every ' +
        'page that uses a button to the server.',
      severity: 'error',
      from: { path: '^src/ui/' },
      to: { path: '^src/(routes|flows|modules|integrations|platform|pwa)/' },
    },
    {
      name: 'modules-not-up-the-stack',
      severity: 'error',
      comment:
        'Modules hold one business area each. Effects across areas (a cancellation revoking a code) happen in ' +
        'flows/, and vendor code lives in integrations/, so a module importing either breaks the layering.',
      from: { path: '^src/modules/' },
      to: { path: '^src/(flows|integrations|routes)/' },
    },
    {
      name: 'integrations-not-up-the-stack',
      severity: 'error',
      comment:
        'Adapters for outside services are called by flows and routes, never the other way round. An adapter ' +
        'that imported flows or routes would be impossible to swap for a fake in tests.',
      from: { path: '^src/integrations/' },
      to: { path: '^src/(flows|routes)/' },
    },
    {
      name: 'drizzle-orm-only-in-the-data-layer',
      severity: 'error',
      comment:
        'New rule, not a relaxed one. Queries live in the module that owns the table (repo.ts, behind ' +
        'index.server.ts) or in platform/db, so a status string, a table name or a tenant filter is written in one ' +
        'place and checked by that module. A flow or server function that imports drizzle-orm writes SQL of its ' +
        'own across modules, and nothing keeps it in step with the code lists. The files in ' +
        'SQL_IN_FLOWS_AND_SERVER are the ones that did so before this rule; each moves its query into a module ' +
        'when it is next changed. It covers all of src/, so a new route, integration or platform file is checked ' +
        'from the day it is added; DATA_LAYER_OUTSIDE_MODULES names the platform and integration files that own ' +
        'their own tables. Type imports are erased and allowed.',
      from: {
        path: '^src/',
        pathNot: [
          MODULE_SERVER_FILES,
          ...DATA_LAYER_OUTSIDE_MODULES,
          ...SQL_IN_FLOWS_AND_SERVER,
          ...TEST_FILES,
        ],
      },
      to: {
        path: '(^|/)node_modules/drizzle-orm/',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'business-code-not-into-the-server-layer',
      severity: 'error',
      comment:
        'server/ holds the server functions the pages call (decision 122): it checks the guest link or the owner ' +
        'session, validates input, calls a flow and shapes the answer. Nothing below it may depend on it, or a ' +
        'flow would start to know about HTTP.',
      from: { path: '^src/(modules|flows|integrations|platform|shared)/' },
      to: { path: '^src/server/' },
    },
    {
      name: 'server-layer-not-into-pages',
      severity: 'error',
      comment:
        'Pages (routes/) and components (ui/) call server functions, never the other way round, so a server ' +
        'function never pulls React code into the server bundle by accident.',
      from: { path: '^src/server/' },
      to: { path: '^src/(routes|ui)/' },
    },

    // --- Integrations: reached through the container and their index.ts only -----------------------------
    {
      name: 'flows-not-to-integrations',
      severity: 'error',
      comment:
        'Flows get their adapters as arguments (AppServices, built by src/container.ts), typed as the module ' +
        'ports. A flow that imported an adapter could not run with a fake, and would tie a use case to a vendor.',
      from: { path: '^src/flows/', pathNot: TEST_FILES },
      to: { path: '^src/integrations/' },
    },
    {
      name: 'server-not-to-integrations',
      severity: 'error',
      comment:
        'Server functions call flows with the services from the container, never an adapter they build ' +
        'themselves: one place decides which adapters exist and how they are configured (docs/architecture.md 4).',
      from: { path: '^src/server/', pathNot: TEST_FILES },
      to: { path: '^src/integrations/' },
    },
    {
      name: 'integrations-only-through-index',
      severity: 'error',
      comment:
        'Code outside src/integrations/<x>/ may import only src/integrations/<x>/index.ts, the adapter factories ' +
        'and the few constants the container needs. The files behind it are free to change.',
      from: { pathNot: ['^src/integrations/', ...TEST_FILES] },
      to: {
        path: '^src/integrations/[^/]+/',
        pathNot: '^src/integrations/[^/]+/index\\.ts$',
      },
    },
    {
      name: 'integrations-not-into-other-integrations-internals',
      severity: 'error',
      comment:
        'One adapter that needs another goes through its index.ts, same as everyone else; inside its own folder ' +
        'it may import anything.',
      from: { path: '^src/integrations/([^/]+)/', pathNot: TEST_FILES },
      to: {
        path: '^src/integrations/[^/]+/',
        pathNot: [
          '^src/integrations/$1/',
          '^src/integrations/[^/]+/index\\.ts$',
        ],
      },
    },
    {
      name: 'no-fakes-in-app-code',
      severity: 'error',
      comment:
        'The fakes in src/integrations/fakes/ stand in for vendors in tests only. One import from app code would ' +
        'ship a fake to production with nothing else failing.',
      from: { pathNot: TEST_FILES },
      to: { path: '^src/integrations/fakes/' },
    },
    {
      name: 'no-test-support-in-app-code',
      severity: 'error',
      comment:
        '*.test-support.ts files hold test databases, fixtures and fakes. App code that imported one would ship ' +
        'test set-up to production.',
      from: { pathNot: TEST_FILES },
      to: { path: '\\.test-support\\.tsx?$' },
    },

    // --- Composition root, env and the scheduler at the edges only -------------------------------------------
    {
      name: 'flows-not-to-composition-root',
      severity: 'error',
      comment:
        'Flows receive their services as an argument (docs/architecture.md 4). A flow that fetched them from ' +
        'src/container.ts could not run with fakes and would build real adapters from env. The Nitro plugin is ' +
        'the one edge in src/flows/: it hands the container to the schedules.',
      from: {
        path: '^src/flows/',
        pathNot: ['^src/flows/scheduled/nitro-plugin\\.ts$', ...TEST_FILES],
      },
      to: { path: '^src/container(-config)?\\.ts$' },
    },
    {
      name: 'composition-root-only-at-the-edges',
      severity: 'error',
      comment:
        'Only the edges (server function files, server-only routes, the Nitro plugin) call getServices(). Below ' +
        'them everything takes services as an argument, which is what lets every work file and flow be tested ' +
        'with fakes. Type imports (AppServices) are fine anywhere.',
      from: {
        pathNot: [
          '^src/container(-config)?\\.ts$',
          ...CONTAINER_EDGES,
          ...TEST_FILES,
        ],
      },
      to: { path: '^src/container\\.ts$', dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'env-only-at-the-edges',
      severity: 'error',
      comment:
        'Environment variables are read and checked in one place (platform/env.ts) and handed out by the few ' +
        'files that build things from them: the container, the database client, the auth server and the ' +
        'request middleware (start.ts). A secret read anywhere else escapes the container and cannot be replaced ' +
        'in tests. Type imports (Env) are fine.',
      from: {
        pathNot: [
          '^src/platform/env\\.ts$',
          '^src/container(-config)?\\.ts$',
          '^src/start\\.ts$',
          '^src/platform/db/client\\.ts$',
          '^src/platform/auth/server\\.ts$',
          ...TEST_FILES,
        ],
      },
      to: {
        path: '^src/platform/env\\.ts$',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'croner-only-in-the-scheduler',
      severity: 'error',
      comment:
        'Timers start in one place (platform/jobs/scheduler.ts, started by the Nitro plugin), behind a lease and a ' +
        'shutdown stop. A cron started anywhere else would run in every process and in tests.',
      from: { pathNot: ['^src/platform/jobs/scheduler\\.ts$', ...TEST_FILES] },
      to: { path: '(^|/)node_modules/croner/' },
    },

    // --- Pages: server code only through server functions ----------------------------------------------------
    {
      name: 'pages-not-to-server-internals',
      severity: 'error',
      comment:
        'Pages (routes/, ui/, pwa/) run in the browser. They call server functions (the files in SERVER_FN_FILES) ' +
        'and nothing else on the server side: a value import of any other file in src/server/ (a *-work.ts file ' +
        'or a helper, listed or new), the container, a flow, platform or an adapter would pull the database client ' +
        'and env reads into the browser bundle. What a page needs from a helper (a sentence, a code list) lives in ' +
        'shared/ or a module door. Type imports are ' +
        'erased (verbatimModuleSyntax), so they are allowed. The browser half of auth is meant for pages. Start ' +
        'import protection (vite.config.ts) refuses the same files in the client build.',
      from: {
        path: '^src/(routes|ui|pwa)/',
        pathNot: [...SERVER_ROUTES, ...TEST_FILES],
      },
      to: {
        path: '^src/(container\\.ts$|flows/|platform/|integrations/|server/)',
        pathNot: [
          SERVER_FN_FILE,
          '^src/platform/auth/client\\.ts$',
          '^src/platform/auth/owner-access\\.ts$',
        ],
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'pages-not-to-flows',
      severity: 'error',
      comment:
        'Pages take their view types from the server function files (src/server/<area>/), which re-export what a ' +
        'page needs, so moving or renaming a flow never touches page code.',
      from: {
        path: '^src/(routes|ui|pwa)/',
        pathNot: [...SERVER_ROUTES, ...TEST_FILES],
      },
      to: { path: '^src/flows/' },
    },

    // --- Browser-only scanner code --------------------------------------------------------------------------
    {
      name: 'scanner-libraries-only-in-mrz-module',
      severity: 'error',
      comment:
        'tesseract.js and mrz are heavy and run on the phone only. Only src/modules/mrz/ may import them, so the ' +
        'server and every other page never pull them in.',
      from: { pathNot: '^src/modules/mrz/' },
      to: { path: BROWSER_ONLY_PACKAGES },
    },
    {
      name: 'scanner-libraries-dynamic-import-only',
      severity: 'error',
      comment:
        'Inside src/modules/mrz/ the libraries must load with import() when the guest taps Scan, not with a ' +
        'static import. A static import would put about 2.8 MB into the check-in page load. A type query ' +
        '(`typeof import(...)`) loads nothing, so it is allowed.',
      from: { path: '^src/modules/mrz/' },
      to: {
        path: BROWSER_ONLY_PACKAGES,
        dynamic: false,
        dependencyTypesNot: ['type-import', 'type-only'],
      },
    },

    // --- Hygiene (warnings) ---------------------------------------------------------------------------------
    {
      name: 'not-to-unresolvable',
      severity: 'warn',
      comment:
        'An import that cannot be resolved is a typo, a missing dependency or a broken alias. Warning only, ' +
        'because scanner packages are not installed until the scanner is built.',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      comment:
        'A source file nothing imports is dead code or a forgotten wire-up. Entry points that the framework ' +
        'loads by convention are excluded below.',
      from: {
        orphan: true,
        pathNot: [
          // Route files: TanStack Router finds them by folder, nothing imports them.
          '^src/routes/',
          // Generated by the router plugin, imported only by the framework.
          '(^|/)routeTree\\.gen\\.ts$',
          // Tests are run by Vitest, not imported.
          '\\.test\\.tsx?$',
          // Framework entry points: global middleware (start.ts) and router set-up (router.tsx).
          '^src/start\\.ts$',
          '^src/router\\.tsx$',
          // Registered by absolute path in vite.config.ts, so Nitro loads it, not the code.
          '^src/flows/scheduled/nitro-plugin\\.ts$',
          // Type declaration files (no runtime import).
          '\\.d\\.ts$',
        ],
      },
      to: {},
    },
  ],

  options: {
    // Packages are recorded (so the rules on croner and the scanner libraries can see an import of them) but not
    // scanned. Not scanned or recorded at all: build output, throwaway spikes, the generated route tree.
    doNotFollow: { path: 'node_modules' },
    exclude: {
      path: ['(^|/)\\.output/', '(^|/)spikes/', '(^|/)routeTree\\.gen\\.ts$'],
    },
    // Count `import type` too: a type-only cycle or layer breach is still a design problem.
    tsPreCompilationDeps: true,
    // Resolves the `#/*` and `@/*` aliases from tsconfig paths.
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
}
