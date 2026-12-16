# MainActivity generation audit

This test executes the captured JavaScript expression that constructs `generatedMainActivity`
and the exact write-guard snippet from the private `post-sync.js` source blob recorded in
`main-activity-generation-evidence.json`.

Run:

```sh
node --test validation/android-packaging-contract/main-activity-generation.test.cjs
```

It verifies the generated package/class, exact registered plugin list and order, current absence
of the native migration lock plugin, and the guard behavior for vanilla, already-generated,
and customized MainActivity files.

Scope limitation: this is a source-pinned extraction test, not execution of the entire private
`post-sync.js`, not a Capacitor sync, and not an APK build. Refresh the snapshot and source blob
SHA after any private source change. A passing test confirms the captured generator contract only.

## Migration backup instrumentation package rewrite finding

The pinned `post-sync.js` statement for `MigrationBackupStorageTest.java` uses a double-escaped
character class in its package replacement regex. The source vector begins with
`package dz.mukhbiri.app;`; the captured expression leaves that package unchanged for a normal
target package such as `com.example.mukhbiri`. The added test executes the exact captured
statement in a VM with a stub filesystem and demonstrates both the current failure and the
behavior of the correctly escaped regex.

This is a confirmed source-audit defect in the private branch snapshot, not a fix. The private
repository remains unchanged. The Android instrumentation build has not yet been used to prove
whether this causes the generated test source to fail compilation in the current build context.
