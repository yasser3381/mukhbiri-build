# Staged migration transaction source mirror

This validation mirror is synchronized from the private feature branch
`feature/daily-report-backup-gate-contract-2026-12-13` for the staged migration transaction layer.

Mirrored source components:
- `daily-report-migration-transaction.js` and its Node tests, including IPC-safe preview tokens and bounded preview lifetime.
- `lan-sync-v2-transaction-coordinator.js` and tests for exact-source, generation-checked commit under a live lock.
- Android native lock-provider adapter and tests for opaque lock tokens and durable fencing.

This mirror does not enable migration, modify production state, or replace platform-source acceptance. Android native plugin/CMake publication integration and Windows Main Process/IPC wiring remain separately verified against the private feature branch.

Coordinator mirror correction: retained the harness-specific refresh and refreshJournal methods while adding the fenced commit API, so the existing lock-context persistence adapter contract remains intact.

The private Android lock provider is mirrored under a separate source-specific module so the harness's existing generic lock-context adapter tests retain their original provider contract. Preview IDs are now independent from operation IDs, allowing two previews in the same generation to be tracked independently and rejected as stale after one commits.

The latest source-mirror validation now keeps the harness-specific Android persistence lock provider separate from the private plugin adapter, uses a unique preview identifier for every preview, and constructs a valid v2 ledger aggregate in the coordinator commit test.
