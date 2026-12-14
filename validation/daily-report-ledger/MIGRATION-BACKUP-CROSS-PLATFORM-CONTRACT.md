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
