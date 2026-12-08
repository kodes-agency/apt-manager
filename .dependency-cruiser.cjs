// Import rules from docs/architecture.md section 6. Run with `pnpm lint:deps`.
// Layers, top to bottom: routes -> flows -> modules (index.ts only) -> platform, shared.
// integrations/ implement module ports and sit beside flows. Each rule says why it exists.

const BROWSER_ONLY_PACKAGES = '(^|/node_modules/)(tesseract\\.js|mrz)(/|$)'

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
      name: 'modules-only-through-index',
      severity: 'error',
      comment:
        'Code outside src/modules/<x>/ may import only src/modules/<x>/index.ts. That file is the public face of ' +
        'the area; everything else inside is free to change without touching the rest of the app.',
      from: { pathNot: '^src/modules/' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: '^src/modules/[^/]+/index\\.ts$',
      },
    },
    {
      name: 'modules-not-into-other-modules-internals',
      severity: 'error',
      comment:
        'A module that needs another module goes through that module index.ts, same as everyone else. Inside ' +
        'its own folder it may import anything. (A module schema.ts has the one exception below.)',
      from: { path: '^src/modules/([^/]+)/(?!schema\\.ts$)' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\\.ts$'],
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
          '^src/modules/[^/]+/index\\.ts$',
          '^src/modules/[^/]+/schema\\.ts$',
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
        'static import. A static import would put about 2.8 MB into the check-in page load.',
      from: { path: '^src/modules/mrz/' },
      to: { path: BROWSER_ONLY_PACKAGES, dynamic: false },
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
    // Not scanned at all: dependencies, build output, throwaway spikes, the generated route tree.
    doNotFollow: { path: 'node_modules' },
    exclude: {
      path: [
        '(^|/)node_modules/',
        '(^|/)\\.output/',
        '(^|/)spikes/',
        '(^|/)routeTree\\.gen\\.ts$',
      ],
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
