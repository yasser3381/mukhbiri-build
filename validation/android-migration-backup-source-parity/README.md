# Android migration-backup source-parity harness

This isolated Gradle project compiles the exact Android plugin and owner-session source snapshots from:

- Private repository: yasser3381/mukhbiri
- Branch: feature/daily-report-backup-gate-contract-2026-12-13
- Commit: 26f05499fe51442a06b8baf4178504dadbd80792

The checked-in Java files are guarded by verify-source-parity.sh using their Git blob IDs. A source change in the private repository must be reviewed and deliberately resnapshotted here; the harness must not silently drift.

This project is separate from the NativeDirectoryOps Debug/Release hooks harness. It validates the exact current private Java implementation, not the more advanced, non-identical implementation in android-migration-backup-compile.

The instrumentation tests exercise exclusive publication/no-replace and dangling-symlink detection against Android filesystem APIs. They do not prove cross-process locking, power-loss durability, the migration UI call path, or production readiness.
