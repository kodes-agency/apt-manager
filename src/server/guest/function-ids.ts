// The ids of the guest server functions, frozen (used by serverFns.generateFunctionId in vite.config.ts). By default
// Start makes an id from the file name and the function name, so moving or renaming a function changes its URL. A
// guest's phone keeps problem reports it could not send in an offline outbox and replays them to the id it knew; a
// changed id would strand them until they are dropped after 14 days. These values are the ids the builds before the
// pinning produced (sha256 of `<file>--<function>`), so queued reports still arrive after a deploy.
//
// Keys are `<file from the project root>--<function name as Start names it>`. When a guest function moves or is
// renamed, change its key and keep its id; a new one gets a new entry (any unused id: the default is fine). The test
// next to this file fails until the list matches the functions in src/server/guest/.

export const GUEST_FUNCTION_IDS: Readonly<Record<string, string>> =
  Object.freeze({
    'src/server/guest/access.ts--getGuestAccess_createServerFn_handler':
      '8a4a365bc7f0fa1da07429225b4d0455db8b8012c6abcf4a28b46c2321ea71ac',
    'src/server/guest/access.ts--pressCodeNotWorkingFn_createServerFn_handler':
      '4091118436a77d19453f8299ee6bf60b754fc340723df12dcf2db878194a7666',
    'src/server/guest/check-in.ts--acceptCheckInRules_createServerFn_handler':
      'b06f41bde776a5dd20068b3c2ab6c0315d46b2d936b805572fedb9aec6a1319c',
    'src/server/guest/check-in.ts--confirmCheckInGuestCard_createServerFn_handler':
      '74d45f67c3e3b205728b017c13276689a0a664cf1417f5edaef3d8ffcad09065',
    'src/server/guest/check-in.ts--confirmCheckInPrivacyNotice_createServerFn_handler':
      '52ed311e21f080c9dd6030c9edcfcb79a58d12e3910871cb934e056fa1fbcfae',
    'src/server/guest/check-in.ts--getCheckInDraft_createServerFn_handler':
      '9aa0589fb6cef62d4e40697724195be04729ecb63a326291f9abd1a0afda24ae',
    'src/server/guest/check-in.ts--getCheckInForm_createServerFn_handler':
      '1bcc9fa1ee4ee1060c39e3f2229c0903d25d06121bfeb7e4d28561573aaff689',
    'src/server/guest/check-in.ts--saveCheckInGuest_createServerFn_handler':
      '80022cad190c7ecd16c470153027122ac4fe2e9aa84324656042131ccfdd9b51',
    'src/server/guest/check-in.ts--submitCheckInForm_createServerFn_handler':
      'd70607637e6b81420f04b763131b50917c3bae67cbe1b08444327152b8b0ac42',
    'src/server/guest/guides.ts--getGuestGuide_createServerFn_handler':
      '116362ee5adbd0e4dc6b639fa59adb1b4599f629a34e7d2a02f2939cef9b6227',
    'src/server/guest/home.ts--getGuestHome_createServerFn_handler':
      '0c258d6174f193b740cabdf7e4166b81243ea7bbd664c5e74858330e39e8b119',
    'src/server/guest/problems.ts--getGuestProblems_createServerFn_handler':
      '6e8725a5a93bd89383c04516157cd9dc4f70a8588e1b32ad94556fef7d8db150',
    'src/server/guest/problems.ts--sendProblemReportFn_createServerFn_handler':
      'ab6349ea46bea88a034a058dc0ed97e1d88ef913d6247c723c151541de52e175',
    'src/server/guest/shell.ts--getGuestShell_createServerFn_handler':
      '9f592a1c02af4f3ca539b3b46ee22c5d71ecc46e903b759abc61d047f4852883',
  })

/**
 * Start's `serverFns.generateFunctionId`: the frozen id of a guest function, or undefined so that every other server
 * function keeps Start's default id.
 */
export function guestFunctionId(opts: {
  readonly filename: string
  readonly functionName: string
}): string | undefined {
  return GUEST_FUNCTION_IDS[`${opts.filename}--${opts.functionName}`]
}
