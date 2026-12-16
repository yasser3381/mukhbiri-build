# Android packaging contract audit

This directory contains a compact, pinned audit record for the private application branch
`feature/daily-report-backup-gate-contract-2026-12-13`. It intentionally stores only short evidence excerpts and Git blob
SHAs; it does not copy private application source into this public validation repository.

Run:

```sh
node --test validation/android-packaging-contract/android-packaging-contract.test.cjs
```

The test protects the recorded audit conclusions:
- `prepare-www` injects `android-bridge.js` and Capacitor uses `www`.
- `post-sync.js` registers the backup plugin but does not mention/register the native lock plugin.
- the inspected Android and Windows workflows do not cover the current private feature branch.

This is a pinned source-audit snapshot, not a live read of the private repository and not proof
that an APK was built or that runtime integration works. Refresh the excerpts and blob SHAs
after any source change. A passing test means the recorded evidence is internally consistent;
it does not mean the missing lock integration has been implemented.