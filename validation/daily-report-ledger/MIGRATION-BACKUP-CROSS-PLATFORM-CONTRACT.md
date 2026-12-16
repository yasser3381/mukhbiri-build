# Daily-report migration backup: cross-platform contract

Status: specification only; this file does not enable migration or claim that either platform is integrated.

## Canonical envelope

The JavaScript builder in `daily-report-migration-backup.js` is the current reference for envelope production. Version 1 contains exactly these ten keys, in this serialization order:

1. `app` — string, exactly `mukhbiri`.
2. `format` — string, exactly `mukhbiri-daily-report-migration-backup`.
3. `version` — integer, exactly `1`.
4. `operationId` — 16 cryptographically random bytes encoded as 32 lowercase hexadecimal characters. It is an opaque operation identifier, not a timestamp or UUID.
5. `createdAt` — canonical UTC timestamp `YYYY-MM-DDTHH:mm:ss.sssZ`.
6. `sourceEncoding` — string, exactly `utf-8`.
7. `sourceBytes` — non-negative safe integer equal to the UTF-8 byte length of `sourceText`.
8. `sourceSha256` — lowercase 64-character SHA-256 hex digest of the UTF-8 bytes of `sourceText`.
9. `sourceText` — exact original application-state JSON text; do not parse and reserialize it during backup creation.
10. `envelopeSha256` — lowercase 64-character SHA-256 hex digest of UTF-8 bytes of compact JSON serialization of keys 1–9 in precisely the order shown above.

The complete envelope is compact JSON serialized in the same order. The parser rejects missing keys, unknown keys, a non-object root, non-canonical JSON serialization, invalid UTF-8, unsupported versions, and any digest or byte-length mismatch. The source is limited to 25 MiB; the complete envelope is limited to 27 MiB. The application-state schema must contain object-valued `settings` and `reference` fields.

## Platform acceptance requirements

Every platform adapter must enforce the same envelope acceptance rules before it reports a verified write or returns restored source text. Native encryption and durable publication are additional storage guarantees; they do not replace envelope validation.

- Reject any key set other than the exact ten-key set. Reject duplicate JSON object keys rather than silently accepting the last occurrence.
- Enforce JSON types exactly. In particular, do not coerce strings, floating-point values, booleans, or null into `version` or `sourceBytes`.
- Enforce canonical timestamp syntax and calendar validity.
- Recompute the source byte length and source digest from UTF-8 bytes.
- Recompute the envelope digest from the prescribed ordered unsigned object, not from an arbitrary map iteration order.
- Require the requested read operation ID to equal the envelope operation ID.
- Preserve `sourceText` byte-for-byte as UTF-8; do not normalize line endings or reserialize the source state.
- Fail closed on malformed, oversized, truncated, or unsupported data. Do not delete a prior backup or silently replace an existing operation ID.

## Confirmed implementation gaps at specification time

- JavaScript currently enforces exact keys, canonical compact envelope JSON, and strict UTF-8 decoding in `parseBytes`.
- Android's `validateEnvelope` currently reads known values from `JSONObject` and verifies the known-field digests, but does not explicitly reject unknown/missing key sets or duplicate JSON keys. Its `optInt` / `optLong` accessors also do not express the same explicit JSON-type contract as JavaScript's strict checks.
- Android's native store is owner-gated and uses AES-GCM, exclusive publication, fsync, and read-back. Those controls do not close the parser parity gaps above.
- Android `status()` deliberately reports `integrationEnabled: false`; this specification does not change that state.
- Windows has a separate native publication helper, but a verified, owner-gated application IPC path has not been established by this validation work.
- The application persistence migration has not been connected to either platform backup adapter.

## Required parity tests before integration

Use the same golden valid envelope and mutation corpus against the JavaScript parser and each native adapter. Both sides must agree on accept/reject outcome and, for accepted input, return identical operation ID, source byte count, source digest, envelope digest, and exact source text.

Required rejection cases include: unknown key; each missing key; duplicate key; string/float/boolean/null for integer fields; uppercase or short operation ID; invalid or non-canonical timestamp; malformed UTF-8; source byte-count mismatch; source digest mismatch; envelope digest mismatch; reordered envelope keys; insignificant whitespace; duplicate operation ID publication; read request with a different operation ID; source and envelope size boundaries.

Integration remains disabled until the parity corpus passes on Android and Windows and the application migration path performs backup write, read-back, and metadata verification before any Journal or snapshot commit.


## Preview / confirmation / commit protocol candidate (validation only)

The validation harness now contains daily-report-migration-transaction.js. It is a platform-neutral orchestration candidate, not an Android or Windows lock implementation and not wired into either application entry point.

The intended order is:

1. preview() reads the authoritative snapshot and generation, adapts a cloned state without mutation, and returns an opaque one-shot preview token bound to the exact source text, SHA-256 digest, generation, and operation ID. A blocked adaptation returns blockers and no commit-capable token.
2. commitPreview(token, true) requires explicit confirmation, acquires the platform lock, validates lock identity, and re-reads the authoritative source before doing backup work.
3. The lock reserves a strictly increasing fencing token. The backup adapter must return a verified result matching the exact operation ID, source text, source digest, and envelope digest.
4. While retaining the same lock, the protocol validates lock identity again and re-reads the source after backup. A source or generation change prevents commit; an already-created backup may remain as an orphan and must not trigger migration.
5. Only then does commitAtomic receive the expected generation, fence, operation ID, source digest, backup digest, and next state text. Its implementation contract is strict: it must atomically enforce the expected generation and latest fence while durably recording the migration in the same commit boundary as the application journal/snapshot. A plain call to the current coordinator.save() plus a separate ledger write does not satisfy this contract.

The preview token is held in a private WeakMap and consumed before any operation with an uncertain durable outcome. A failed or ambiguous commit therefore requires reopen/reconciliation and a fresh preview; it must not blindly retry the same token. All mutating persistence operations, not only migration, must participate in the same platform lock domain, otherwise another writer can bypass the migration lock.

The Node test candidate covers read-only preview, explicit confirmation, successful ordering, stale preview rejection, source mutation during backup, backup mismatch/failure, lock identity loss, one-shot handling of uncertain commit, commit identity/generation validation, and competing previews. Local Node 22 run after adding explicit stale-generation/stale-fence result handling: 13/13 tests passed. CI on Ubuntu and Windows is required before accepting even this orchestration candidate.

Not yet implemented or proven: native Windows cross-process lock; wiring the lock into every writer; Android and Windows commitAtomic implementations that atomically couple generation/fencing with journal/snapshot durability; process-kill tests at every commit boundary; application IPC/UI preview and confirmation; source-private integration. Until those are complete, keep migration disabled and do not expose the commit path.


## Windows cross-process lock candidate (validation only)

The validation harness includes `desktop-windows/windows-exclusive-file-lock-candidate.js`. It starts the inbox Windows PowerShell host and asks a small inline .NET P/Invoke helper to open one canonical lock file through `CreateFileW` using share mode 0, `OPEN_ALWAYS`, and `FILE_FLAG_OPEN_REPARSE_POINT`. The helper rejects directory/reparse-point handles and holds the OS handle until its stdin closes. A second independent process receives a sharing violation while the first handle is held; Windows releases the handle if the owner helper process is terminated.

Windows CI passed three platform-specific tests: independent-process serialization/release, kernel handle release after owner-process termination, and reparse-point rejection. Linux CI skips these three OS-specific tests and passes the remaining suite.

This is a candidate, not an accepted production lock. It depends on a PowerShell child process, assumes the lock file's parent is a trusted application-private directory, and only coordinates callers that use the exact same canonical lock-file path. The lock is not yet injected into persistence, journal, snapshot, import, conflict resolution, or any other writer. It does not make the existing journal append plus snapshot replacement a single atomic commit. Before production use, review PowerShell availability/packaging policy, parent-directory ACL and identity, process lifecycle under Electron shutdown/update, lock-path canonicalization, and integrate one shared lock domain across every mutation and read that must observe a consistent transaction.


## Persistence-wide lock enforcement and stale-cache refresh candidate (validation only)

The persistence facade now requires a `lockProvider.acquire()` adapter. It holds the returned `assertCurrent()/close()` handle across initialization, load, save, export, import, migration, and conflict-resolution operations. A lock release failure after an operation is marked `outcomeMayBeCommitted`; loss detected after the operation is reported as `PERSISTENCE_LOCK_LOST_AFTER_OPERATION` for reconciliation rather than a blind retry.

The journal adds `reload()`, which discards in-memory journal state and re-reads the durable journal. The coordinator adds `refresh()` to reload journal plus snapshot projection, and `refreshJournal()` for conflict resolution where the coordinator must remain closed until all journal conflicts are resolved. Under the lock, the persistence facade refreshes cached state whenever an existing snapshot/data set is present. Empty, never-initialized storage remains empty until a write is requested.

A regression test creates two independent persistence instances over the same backing journal/snapshot and shared test lock. Both are opened before either writes; the first writes one record, then the second must reload durable state under the lock before adding a second record. Reopening must retain both records. This test caught a stale-cache defect: merely serializing writers is insufficient if a process retains an old in-memory journal and overwrites newer durable bytes.

GitHub Actions [Run 49776112128](https://github.com/yasser3381/mukhbiri-build/actions/runs/49776112128) passed:
- Windows job `153347027496`: 179 tests, 179 pass, 0 fail, 0 skipped.
- Ubuntu job `153347027174`: 176 pass, 0 fail, 3 Windows-only tests skipped.

Important limit: the persistence test uses a deterministic in-process test lock provider. The separate Windows OS lock candidate has its own Windows process tests, but they have not yet been combined end-to-end with the real Windows journal/snapshot file adapters. This is still a validation harness contract, not production wiring. Every actual writer in the app must use the same OS lock provider and refresh path; Android needs its own native provider with the same contract. Durable `commitAtomic` and process-kill recovery at journal/snapshot boundaries remain unimplemented.


## Windows file-backed persistence + OS lock integration candidate (validation only)

Added desktop-windows/windows-atomic-text-storage-candidate.js. It writes each journal/snapshot text to a unique exclusive temporary file, fsyncs that file, then uses MoveFileExW with MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH (flags 9) to replace the target. It reads the target back and requires exact text equality. This adapter is Windows-only and does not claim directory-fsync semantics; it is not the application's production storage adapter.

Added an end-to-end harness test that constructs two independent persistence facades with separate journal instances, separate file-storage adapter objects, and the real Windows PowerShell/.NET CreateFileW exclusive lock provider, all pointed at the same temporary journal, snapshot, and lock paths. Both facades are opened before writes; one writes a record, the other then writes a second record. A third facade reopens from disk and verifies that both records remain. This exercises the actual Windows lock handle and file-backed journal/snapshot adapters together, rather than an in-memory test lock.

GitHub Actions [Run 49776863699](https://github.com/yasser3381/mukhbiri-build/actions/runs/49776863699) passed:
- Windows job 153349631586: 180 tests, 180 pass, 0 fail, 0 skipped. The new file-backed OS-lock integration test passed.
- Ubuntu job 153349632346: 176 pass, 0 fail, 4 Windows-only tests skipped.

Scope limits: the two persistence facades are independent instances inside one Node test process; the OS lock itself is held by separate PowerShell helper processes. This is not yet a test with two independent Electron/Node application processes. The candidate adapter is not wired into the private app, and it does not yet implement a full atomic journal+snapshot migration commit or process-kill recovery at each boundary. Parent-directory ACL/reparse-point policy and lock wait/retry behavior still require review. Android needs a matching native lock-provider implementation and the same persistence refresh contract.


## Separate Windows application-process persistence test

Added a second Windows-only test that launches three separate Node processes using the same real journal file, snapshot file, and exclusive OS lock path. Process one commits the first record, process two starts independently and commits a second record after reloading durable state under the OS lock, and process three reopens and verifies both records. This closes the prior test-scope gap where the two persistence facades were separate objects but lived in one Node process.

GitHub Actions [Run 49777402255](https://github.com/yasser3381/mukhbiri-build/actions/runs/49777402255) passed:
- Windows job: 181 tests, 181 pass, 0 fail, 0 skipped; the separate-process test passed.
- Ubuntu job: 176 pass, 0 fail, 5 Windows-only tests skipped.

The process-level writes are sequential, not simultaneous. Simultaneous acquisition is still covered at the OS lock-helper level, where a second holder is rejected while the first holds the file handle. A blocking wait/retry policy for persistence callers remains to be designed and tested. This still does not test two full Electron application processes, production storage wiring, Android, or crash recovery across every journal/snapshot commit boundary.


## Windows lock wait policy and concurrent cross-process import

The Windows lock candidate now accepts a bounded waitTimeoutMs (0 to 120000 ms). The PowerShell/.NET helper retries only Windows sharing/lock violations (Win32 32/33) at 25 ms intervals; all other errors remain fail-closed. The default remains fail-fast; the persistence integration adapter opts into a 30-second wait. A dedicated Windows test confirms a waiting owner acquires after the current owner releases the handle.

Added a stronger concurrent integration test: two separate Node processes import distinct, independently generated journal envelopes at the same time into one real file-backed journal/snapshot pair under the same Windows OS lock. The lock serializes the imports; the second process refreshes durable journal/snapshot state after acquiring the lock; a third process reopens and confirms both records survived.

GitHub Actions [Run 49778278675](https://github.com/yasser3381/mukhbiri-build/actions/runs/49778278675) passed:
- Windows: 183 tests, 183 pass, 0 fail, 0 skipped. Includes the wait/release and concurrent separate-process import tests.
- Ubuntu: 176 pass, 0 fail, 7 Windows-only tests skipped.

This still validates only the isolated harness candidate. It does not prove production app integration, Android lock implementation, process-kill recovery at every journal/snapshot boundary, or atomic commit coupling generation/fence with the journal and snapshot. The wait timeout and polling policy also need review against real application shutdown and responsiveness requirements.


## Bounded Windows lock waiting and simultaneous process imports (validation only)

The Windows exclusive lock helper now accepts waitTimeoutMs from 0 to 120000 ms. It retries only Win32 sharing/lock violations 32/33, at 25 ms intervals; all other errors remain fail-closed. Default behavior remains fail-fast. The Windows persistence test provider uses a 30-second wait. A dedicated test proves a waiter acquires after the current owner releases the lock.

A concurrent cross-process integration test now creates two independent source journal envelopes, then launches two separate Node processes simultaneously to import their distinct records into the same file-backed target journal and snapshot. Both processes use the real Windows OS lock and bounded wait; the later holder refreshes the durable state before importing. A third process reopens and confirms both records are present.

GitHub Actions [Run 49778278675](https://github.com/yasser3381/mukhbiri-build/actions/runs/49778278675) passed: Windows 183/183, 0 fail, 0 skipped; Ubuntu 176 pass, 0 fail, 7 Windows-only tests skipped.

This remains an isolated validation candidate. It does not establish production integration, Android native lock wiring, full Electron app behavior, process-kill recovery at every journal/snapshot boundary, or an atomic commit that binds generation/fence to journal and snapshot durability.
