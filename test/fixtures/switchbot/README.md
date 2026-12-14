# SwitchBot fixture replies

Handwritten replies in the shape of the SwitchBot Open API v1.1 docs (README and `devices/locks-security/*.md`),
not recordings. The `keyList` passwords were encrypted with the fake secret `00112233445566778899aabbccddeeff`
(AES-128-CBC, key = the hex secret, hex `iv`, Base64 text; the key derivation is a guess, see
`src/integrations/switchbot/key-password.ts`). Key 4 (`Cleaner`) uses another key on purpose, so it cannot be
decrypted. Listed PINs: key 3 `48213597`, key 5 `90817263`.

The contract suites (`test/contracts`) replay these replies as exchanges (`exchanges.ts`). Run
`pnpm record:switchbot` against the staging account to replace them with redacted recordings in `recorded/`; a
recording of the same name takes over from the handwritten stand-in.

A recorded `devices-list` has its passwords and `iv` redacted, so it lists no PIN. The decryption therefore keeps its own
case in `test/contracts/access-provider.contract.test.ts`, on `ENCRYPTED_KEY_LIST` (`exchanges.ts`): the handwritten key
list above, which no recording replaces.
