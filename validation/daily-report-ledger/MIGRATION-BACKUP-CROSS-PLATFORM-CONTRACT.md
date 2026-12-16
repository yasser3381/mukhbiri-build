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
