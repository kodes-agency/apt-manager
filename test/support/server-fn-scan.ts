// Finds every server function in the source and checks that each one is guarded. Two tests use it: the fast unit test
// (src/server/server-fn-guards.test.ts) checks the source, and the e2e test (test/e2e/server-fn-guards-all.e2e.test.ts)
// checks the same list against the production build and calls every function over HTTP.
//
// Start finds server functions by looking for `createServerFn(...)` chains assigned to an exported constant, so a
// function made inside another function (a factory) is never compiled into the build. That is why this scan only
// accepts that one shape and fails on any other use of `createServerFn`, instead of trying to follow it.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

export interface ServerFnInfo {
  readonly name: string
  /** Path from the repository root, with forward slashes. */
  readonly file: string
  readonly method: 'GET' | 'POST'
  /** Identifiers passed to `.middleware([...])`, in order, and where the chain puts them. */
  readonly middleware: readonly string[]
  /** True when `.middleware(...)` comes before `.handler(...)`, so it wraps the handler. */
  readonly hasMiddlewareBeforeHandler: boolean
  /** Whether the file imports `adminAuth` from the real module, not a look-alike of its own. */
  readonly importsAdminAuth: boolean
  /** Whether the file imports `openLinkForRequest` from its real module, not a look-alike of its own. */
  readonly importsGuestGuard: boolean
  /** Whether the handler (or a same-file function it calls) calls `openLinkForRequest`. */
  readonly handlerOpensGuestLink: boolean
  /**
   * What the handler calls before it reaches `openLinkForRequest`, or while the guard is still running (beside it in
   * `Promise.all`, or after it without an `await`), other than reading the services, a header or its own input; empty
   * when the guard comes first. Callbacks and other functions defined along the way do not count.
   */
  readonly workBeforeGuestGuard: readonly string[]
  /** The name of a handler passed by name that is not a function in the same file, so the scan cannot read it. */
  readonly unresolvedHandler: string | null
}

export interface ScanResult {
  readonly functions: readonly ServerFnInfo[]
  /** `createServerFn` used in any shape other than `export const x = createServerFn(...)...`. */
  readonly strayUses: readonly string[]
}

export type ServerFnCategory = 'admin' | 'guest' | 'public'

const ADMIN_AUTH_MODULE = '#/platform/auth/admin-auth'
/** The ways the real guest guard module is imported: from a sibling file or by its full path. */
const GUEST_GUARD_MODULES = ['./open-link', '#/server/guest/open-link']
const START_FN_FACTORY = 'createServerFn'
/** Calls a guest handler may make before the guard: they read the request and change nothing. */
const SETUP_CALLS = new Set(['getServices', 'getRequestHeader'])

/** The guard the guest functions must reach (src/server/guest/open-link.ts). */
export const GUEST_GUARD = 'openLinkForRequest'
/** The admin middleware every admin function must list (src/platform/auth/admin-auth.ts). */
export const ADMIN_GUARD = 'adminAuth'
export const ADMIN_DIR = 'src/server/admin/'
export const GUEST_DIR = 'src/server/guest/'

/**
 * Server functions that need neither guard, and why. An entry matches by name and file, so the same name somewhere
 * else is not covered. A new entry needs a reason a reviewer can check.
 */
export const PUBLIC_SERVER_FNS: ReadonlyArray<{
  readonly name: string
  readonly file: string
  readonly reason: string
}> = [
  {
    name: 'getOwnerStatus',
    file: 'src/server/admin/owner-status.ts',
    reason:
      'Public by design: the sign-in page and the admin layout call it to learn whether the caller is signed in, so it ' +
      'must answer before there is a session. It returns three booleans about the session of the caller and no other data.',
  },
]

function walk(dir: string, found: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, found)
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
      found.push(path)
  }
  return found
}

/** The names `createServerFn` is bound to in a file: its own name and any alias (`import { createServerFn as x }`). */
function factoryNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>([START_FN_FACTORY])
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements) {
      if ((element.propertyName ?? element.name).text === START_FN_FACTORY)
        names.add(element.name.text)
    }
  }
  return names
}

/** `createServerFn(..)`, `alias(..)` or `Namespace.createServerFn(..)`: the first call of a chain. */
function isFactoryCall(node: ts.Node, names: ReadonlySet<string>): boolean {
  if (!ts.isCallExpression(node)) return false
  const callee = node.expression
  if (ts.isIdentifier(callee)) return names.has(callee.text)
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === START_FN_FACTORY
  )
}

/** The first call of a chain: the factory call when there is one, else whatever the chain starts from. */
function rootOfChain(
  expression: ts.Expression,
  names: ReadonlySet<string>,
): ts.Expression {
  let current = expression
  while (
    ts.isCallExpression(current) &&
    ts.isPropertyAccessExpression(current.expression) &&
    !isFactoryCall(current, names)
  ) {
    current = current.expression.expression
  }
  return current
}

/** The calls of a chain from the first to the last: `createServerFn(..)`, `.middleware(..)`, `.handler(..)`. */
function chainSteps(
  expression: ts.Expression,
): Array<{ readonly name: string; readonly call: ts.CallExpression }> {
  const steps: Array<{ name: string; call: ts.CallExpression }> = []
  let current = expression
  while (
    ts.isCallExpression(current) &&
    ts.isPropertyAccessExpression(current.expression)
  ) {
    steps.unshift({ name: current.expression.name.text, call: current })
    current = current.expression.expression
  }
  return steps
}

function methodOf(call: ts.CallExpression): 'GET' | 'POST' {
  const options = call.arguments.at(0)
  if (options && ts.isObjectLiteralExpression(options)) {
    for (const property of options.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === 'method' &&
        ts.isStringLiteralLike(property.initializer) &&
        property.initializer.text === 'POST'
      )
        return 'POST'
    }
  }
  // Start's default is GET.
  return 'GET'
}

function middlewareNames(call: ts.CallExpression): string[] {
  const list = call.arguments.at(0)
  if (!list || !ts.isArrayLiteralExpression(list)) return []
  return list.elements.map((element) =>
    ts.isIdentifier(element) ? element.text : '<expression>',
  )
}

function isFunctionBoundary(node: ts.Node): boolean {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node)
  )
}

/** The calls in a node that run when the node runs, in source order. A function defined along the way is skipped. */
function immediateCalls(node: ts.Node): ts.CallExpression[] {
  const calls: ts.CallExpression[] = []
  const visit = (child: ts.Node): void => {
    if (isFunctionBoundary(child)) return
    if (ts.isCallExpression(child)) calls.push(child)
    ts.forEachChild(child, visit)
  }
  visit(node)
  return calls.sort((x, y) => x.getStart() - y.getStart())
}

/** The name a call uses: `openLinkForRequest`, or `services.db.insert` for a method call. */
function calleeText(call: ts.CallExpression): string {
  return call.expression.getText()
}

/** The handler's validated input: a guest function reads its token from `data`. */
const INPUT_NAME = 'data'

/**
 * A method call on the handler's own input (`data.token.trim()`): it reads a value the validator already checked and
 * touches no service, so it is not work.
 */
function readsInput(call: ts.CallExpression): boolean {
  if (!ts.isPropertyAccessExpression(call.expression)) return false
  let target: ts.Expression = call.expression
  while (
    ts.isPropertyAccessExpression(target) ||
    ts.isElementAccessExpression(target) ||
    ts.isCallExpression(target) ||
    ts.isNonNullExpression(target) ||
    ts.isParenthesizedExpression(target)
  )
    target = target.expression
  return ts.isIdentifier(target) && target.text === INPUT_NAME
}

/** Whether `outer` contains `inner` (and is not it). */
const encloses = (outer: ts.Node, inner: ts.Node): boolean =>
  outer !== inner &&
  outer.getStart() <= inner.getStart() &&
  outer.getEnd() >= inner.getEnd()

/** The node a value flows into, past any parentheses around it. */
function consumerOf(node: ts.Node): ts.Node {
  let current = node.parent
  while (ts.isParenthesizedExpression(current)) current = current.parent
  return current
}

/** `await openLinkForRequest(..)`: the rest of its statement runs only once the guard has answered. */
const isAwaitedDirectly = (guard: ts.CallExpression): boolean =>
  ts.isAwaitExpression(consumerOf(guard))

/**
 * Whether the guard has answered by the end of its statement: it is awaited, or it is part of an expression that is
 * (`await Promise.all([guard, ..])`), or its statement returns it.
 */
function settlesInStatement(
  guard: ts.CallExpression,
  statement: ts.Node,
): boolean {
  for (let node: ts.Node = guard; node !== statement; node = node.parent) {
    if (ts.isAwaitExpression(node) || ts.isReturnStatement(node.parent))
      return true
  }
  return ts.isReturnStatement(statement) || !ts.isBlock(statement.parent)
}

/**
 * What a function body calls before a guard call has answered, other than the harmless reads in SETUP_CALLS and reads
 * of its own input. The guard is the first call to a name in `guarded`; a body that never calls one has nothing
 * "before" it. Counted: the statements before the guard's; in its statement, the calls that run first (earlier, or in
 * the guard's arguments) and, unless the guard is awaited right there, those after it, which start while it runs
 * (`Promise.all([guard, work])`); and, unless the statement waits for the guard, every later statement.
 */
function workBeforeGuard(
  body: ts.Node,
  guarded: ReadonlySet<string>,
): string[] {
  const statements = ts.isBlock(body) ? [...body.statements] : [body]
  for (const [index, statement] of statements.entries()) {
    const calls = immediateCalls(statement)
    const guard = calls.find(
      (call) =>
        ts.isIdentifier(call.expression) && guarded.has(call.expression.text),
    )
    // No guard yet: anything this statement calls is counted when a later statement reaches the guard.
    if (guard === undefined) continue
    const awaited = isAwaitedDirectly(guard)
    const inStatement = calls.filter(
      (call) =>
        call !== guard &&
        // A call around the guard (Promise.all, a .then) only receives what the guard gives back.
        !encloses(call, guard) &&
        (call.getEnd() <= guard.getStart() ||
          encloses(guard, call) ||
          !awaited),
    )
    const later = settlesInStatement(guard, statement)
      ? []
      : statements.slice(index + 1).flatMap(immediateCalls)
    return [
      ...statements.slice(0, index).flatMap(immediateCalls),
      ...inStatement,
      ...later,
    ]
      .filter((call) => !readsInput(call))
      .map(calleeText)
      .filter((name) => !SETUP_CALLS.has(name))
  }
  return []
}

/** Whether a function body calls a name in `guarded` (outside any function defined inside it). */
function callsGuard(body: ts.Node, guarded: ReadonlySet<string>): boolean {
  return immediateCalls(body).some(
    (call) =>
      ts.isIdentifier(call.expression) && guarded.has(call.expression.text),
  )
}

/** The bodies of a file's top-level functions (declarations and arrow-function or function-expression constants). */
function functionBodies(sourceFile: ts.SourceFile): Map<string, ts.Node> {
  const bodies = new Map<string, ts.Node>()
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body)
      bodies.set(statement.name.text, statement.body)
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const init = declaration.initializer
        if (
          ts.isIdentifier(declaration.name) &&
          init &&
          (ts.isArrowFunction(init) || ts.isFunctionExpression(init))
        )
          bodies.set(declaration.name.text, init.body)
      }
    }
  }
  return bodies
}

/**
 * Top-level functions of a file that open the guest link first. The guard itself counts only when the file imports it
 * from its real module; a helper counts only when its own body calls a guarded name before doing other work.
 */
function guardedHelpers(
  bodies: ReadonlyMap<string, ts.Node>,
  importsGuard: boolean,
): Set<string> {
  const guarded = new Set<string>(importsGuard ? [GUEST_GUARD] : [])
  let grew = true
  while (grew) {
    grew = false
    for (const [name, body] of bodies) {
      if (guarded.has(name) || name === GUEST_GUARD) continue
      if (
        callsGuard(body, guarded) &&
        workBeforeGuard(body, guarded).length === 0
      ) {
        guarded.add(name)
        grew = true
      }
    }
  }
  return guarded
}

function importsNamed(
  sourceFile: ts.SourceFile,
  modules: readonly string[],
  name: string,
): boolean {
  return sourceFile.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      modules.includes(statement.moduleSpecifier.text) &&
      statement.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (element) =>
          element.name.text === name &&
          (element.propertyName ?? element.name).text === name,
      ),
  )
}

/** Reads one file's text. `file` is the path shown in results (from the repository root). */
export function scanSource(file: string, text: string): ScanResult {
  const sourceFile = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const names = factoryNames(sourceFile)
  const importsGuestGuard = importsNamed(
    sourceFile,
    GUEST_GUARD_MODULES,
    GUEST_GUARD,
  )
  const bodies = functionBodies(sourceFile)
  const guarded = guardedHelpers(bodies, importsGuestGuard)
  const importsAdminAuth = importsNamed(
    sourceFile,
    [ADMIN_AUTH_MODULE],
    ADMIN_GUARD,
  )
  const functions: ServerFnInfo[] = []
  const accepted = new Set<ts.Node>()

  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const isExported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    )
    if (isExported !== true) continue
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer
      if (!ts.isIdentifier(declaration.name) || !init) continue
      const root = rootOfChain(init, names)
      if (!ts.isCallExpression(root) || !isFactoryCall(root, names)) continue
      accepted.add(root)
      const steps = chainSteps(init)
      const middlewareIndex = steps.findIndex((s) => s.name === 'middleware')
      const handlerIndex = steps.findIndex((s) => s.name === 'handler')
      const handler = steps.at(handlerIndex)?.call.arguments.at(0)
      // An inline handler, or one passed by name and defined in this file: both are read the same way.
      const handlerBody =
        handler === undefined
          ? undefined
          : ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)
            ? handler.body
            : ts.isIdentifier(handler)
              ? bodies.get(handler.text)
              : undefined
      const unresolvedHandler =
        handler !== undefined &&
        ts.isIdentifier(handler) &&
        handlerBody === undefined
          ? handler.text
          : null
      const middlewareStep = steps.at(middlewareIndex)
      functions.push({
        name: declaration.name.text,
        file,
        method: methodOf(root),
        middleware: middlewareStep ? middlewareNames(middlewareStep.call) : [],
        hasMiddlewareBeforeHandler:
          middlewareIndex !== -1 &&
          handlerIndex !== -1 &&
          middlewareIndex < handlerIndex,
        importsAdminAuth,
        importsGuestGuard,
        handlerOpensGuestLink:
          handlerBody !== undefined && callsGuard(handlerBody, guarded),
        workBeforeGuestGuard:
          handlerBody === undefined
            ? []
            : workBeforeGuard(handlerBody, guarded),
        unresolvedHandler,
      })
    }
  }

  // Every other mention of the factory is a use this scan cannot follow: a call inside another function, or the
  // factory itself passed around (`const make = createServerFn`).
  const strayUses: string[] = []
  const isAcceptedCallee = (node: ts.Node): boolean =>
    ts.isCallExpression(node.parent) &&
    node.parent.expression === node &&
    accepted.has(node.parent)
  const report = (node: ts.Node): void => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(
      node.getStart(sourceFile),
    )
    strayUses.push(`${file}:${line + 1}`)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === START_FN_FACTORY
    ) {
      if (!isAcceptedCallee(node)) report(node)
      ts.forEachChild(node.expression, visit)
      return
    }
    const isReference =
      ts.isIdentifier(node) &&
      names.has(node.text) &&
      !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
    if (isReference && !isAcceptedCallee(node)) report(node)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return { functions, strayUses }
}

/** Scans every non-test source file under `<root>/src` that mentions `createServerFn`. */
export function scanServerFns(root: string): ScanResult {
  const functions: ServerFnInfo[] = []
  const strayUses: string[] = []
  for (const path of walk(join(root, 'src'), [])) {
    const text = readFileSync(path, 'utf8')
    if (!text.includes('createServerFn')) continue
    const file = relative(root, path).split('\\').join('/')
    const result = scanSource(file, text)
    functions.push(...result.functions)
    strayUses.push(...result.strayUses)
  }
  return { functions, strayUses }
}

export function categoryOf(fn: ServerFnInfo): ServerFnCategory | null {
  if (PUBLIC_SERVER_FNS.some((p) => p.name === fn.name && p.file === fn.file))
    return 'public'
  if (fn.file.startsWith(ADMIN_DIR)) return 'admin'
  if (fn.file.startsWith(GUEST_DIR)) return 'guest'
  return null
}

/** Everything wrong with the list: an unplaced or unguarded function, a stray use, a stale allowlist entry. */
export function findGuardProblems(scan: ScanResult): string[] {
  const problems: string[] = []
  for (const use of scan.strayUses)
    problems.push(
      `${use}: createServerFn is used outside "export const name = createServerFn(...)"; Start cannot compile it, and this check cannot see its guard`,
    )
  const seen = new Set<string>()
  for (const fn of scan.functions) {
    if (seen.has(fn.name))
      problems.push(
        `${fn.file}: the name ${fn.name} is used twice; the build tells functions apart by name`,
      )
    seen.add(fn.name)
    const category = categoryOf(fn)
    if (category === null)
      problems.push(
        `${fn.file}: ${fn.name} is in no category (put it under ${ADMIN_DIR} or ${GUEST_DIR}, or add it to PUBLIC_SERVER_FNS with a reason)`,
      )
    if (category === 'admin') {
      if (
        !fn.importsAdminAuth ||
        !fn.hasMiddlewareBeforeHandler ||
        !fn.middleware.includes(ADMIN_GUARD)
      )
        problems.push(
          `${fn.file}: admin function ${fn.name} lacks .middleware([${ADMIN_GUARD}]) before .handler(...), with ${ADMIN_GUARD} imported from ${ADMIN_AUTH_MODULE}`,
        )
    }
    if (category === 'guest') {
      if (!fn.importsGuestGuard)
        problems.push(
          `${fn.file}: guest function ${fn.name} does not import ${GUEST_GUARD} from ./open-link (a look-alike of the same name does not count)`,
        )
      else if (fn.unresolvedHandler !== null)
        problems.push(
          `${fn.file}: guest function ${fn.name} passes its handler by a name this check cannot follow (${fn.unresolvedHandler}); write it inline or as a function in the same file`,
        )
      else if (!fn.handlerOpensGuestLink)
        problems.push(
          `${fn.file}: guest function ${fn.name} does not reach ${GUEST_GUARD}`,
        )
      else if (fn.workBeforeGuestGuard.length > 0)
        problems.push(
          `${fn.file}: guest function ${fn.name} does work before ${GUEST_GUARD} (${fn.workBeforeGuestGuard.join(', ')}); the guard must come first`,
        )
    }
  }
  for (const entry of PUBLIC_SERVER_FNS) {
    const found = scan.functions.some(
      (fn) => fn.name === entry.name && fn.file === entry.file,
    )
    if (!found)
      problems.push(
        `PUBLIC_SERVER_FNS lists ${entry.name} in ${entry.file}, which is not there any more; remove the entry`,
      )
  }
  return problems
}

/**
 * Routes that answer plain HTTP with their own handlers (`server: { handlers: { ... } }`). They sit beside the
 * server functions but are not server functions, so the scan above cannot see them; this list is the one place that
 * says why each is safe to leave open to whoever calls it. A new entry needs a reason a reviewer can check.
 */
export const HANDLER_ROUTES: ReadonlyArray<{
  readonly file: string
  readonly reason: string
}> = [
  {
    file: 'src/routes/webhooks/beds24.ts',
    reason:
      'The Beds24 webhook: the flow checks the shared secret header before it reads or copies the body, and answers 401 ' +
      'without one (src/flows/receive-beds24-webhook.test.ts and the operations e2e test cover it).',
  },
  {
    file: 'src/routes/api/guide-photos.$guideId.ts',
    reason:
      'The owner photo handler verifies the session and second factor. Global CSRF protection applies to the JPEG POST (guides e2e).',
  },
  {
    file: 'src/routes/s.$token/photos.$slug.$photoId.ts',
    reason:
      'Photo reads always open the guest link and check the current guide visibility and photo membership (guides e2e).',
  },
  {
    file: 'src/routes/api/auth/$.ts',
    reason:
      "Better Auth's own endpoints: only the paths in src/platform/auth/http-allowlist.ts are passed on, every other " +
      'path answers 404, and sign-in is rate limited and checked by the admin-auth e2e test.',
  },
  {
    file: 'src/routes/healthz.ts',
    reason:
      "Railway's health check: public by design, answers only a status code and one of three fixed words, and reads nothing " +
      'that belongs to a guest or to the owner (src/server/health-work.test.ts).',
  },
]

/** Whether a source file defines a route with its own handlers (or the older `createServerFileRoute`). */
export function definesHandlerRoute(file: string, text: string): boolean {
  const sourceFile = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  let found = false
  const visit = (node: ts.Node): void => {
    if (found) return
    if (
      (ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
      node.name.getText(sourceFile).replace(/^['"]|['"]$/g, '') === 'handlers'
    )
      found = true
    if (ts.isIdentifier(node) && node.text === 'createServerFileRoute')
      found = true
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

/** The files under `<root>/src/routes` that define handlers of their own. */
export function scanHandlerRoutes(root: string): string[] {
  const found: string[] = []
  for (const path of walk(join(root, 'src', 'routes'), [])) {
    const file = relative(root, path).split('\\').join('/')
    if (definesHandlerRoute(file, readFileSync(path, 'utf8'))) found.push(file)
  }
  return found.sort()
}

/** A handler route that is not listed, and a listed one that is gone. */
export function findHandlerRouteProblems(found: readonly string[]): string[] {
  const problems: string[] = []
  for (const file of found) {
    if (!HANDLER_ROUTES.some((entry) => entry.file === file))
      problems.push(
        `${file}: defines HTTP handlers of its own, which no test lists or probes (add it to HANDLER_ROUTES with the reason it is safe, or probe it in an e2e test)`,
      )
  }
  for (const entry of HANDLER_ROUTES) {
    if (!found.includes(entry.file))
      problems.push(
        `HANDLER_ROUTES lists ${entry.file}, which has no handlers any more; remove the entry`,
      )
  }
  return problems
}
