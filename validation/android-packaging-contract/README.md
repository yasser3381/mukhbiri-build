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