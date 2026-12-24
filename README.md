# Mukhbiri Build

Public repository dedicated to controlled, free GitHub Actions validation, Android/Windows builds, and direct publication of Mukhbiri releases.

## Repository roles

- `yasser3381/mukhbiri`: private application source and development branches.
- `yasser3381/mukhbiri-build`: this public build/CI repository. It checks out an explicitly selected private source branch using the repository secret `MUKHBIRI_SOURCE_READ_TOKEN`, runs regression and Chromium checks, builds signed Android and Windows packages, and publishes directly.
- `yasser3381/mukhbiri-updates`: public distribution repository. It hosts Windows releases, the Android APK release channel, and `android-latest.json` for in-app update discovery.

## Release controls

- Releases must use an explicitly reviewed source branch and synchronized Android/Windows version values.
- The original Android signing identity must be preserved and verified against the pinned trusted certificate fingerprint. Never replace or expose the keystore or its password.
- Run the source regression suite, Chromium UI checks, Android signing checks, and Windows regression suite before publication.
- Publish binaries directly to `mukhbiri-updates`; do not upload GitHub Actions artifacts as the distribution method.
- Update the Android live manifest only after both platform binaries have been uploaded successfully and the new versionCode has been verified as strictly increasing.
- Do not publish a release from an unvalidated branch or change the stable application version outside the agreed release plan.

## Latest verified public release

- Latest published version: `2.0.40` (verified from successful build-and-publish run #75 on 2026-12-21).
- Android update manifest: [android-latest.json](https://raw.githubusercontent.com/yasser3381/mukhbiri-updates/main/android-latest.json) — versionName `2.0.40`, versionCode `29963693`.
- Android APK: [direct download](https://github.com/yasser3381/mukhbiri-updates/releases/download/android-latest/app-release.apk).
- Windows release: [v2.0.40](https://github.com/yasser3381/mukhbiri-updates/releases/tag/v2.0.40).
- Successful publication run: [GitHub Actions #75](https://github.com/yasser3381/mukhbiri-build/actions/runs/50717225920).

## Workflows

- `.github/workflows/build-and-publish.yml`: controlled Android/Windows build, signing, and direct publication to `mukhbiri-updates`. Run only after source review and all required validations.
- `.github/workflows/development-regression-validation.yml`: manually selected private source branch regression checks; test-only, no package or release publication.
- `.github/workflows/development-build-validation.yml`: development build validation; inspect its inputs and safeguards before use.
- `.github/workflows/sync-v2-source-validation.yml`: Sync v2 JSON Schema and synthetic contract tests; test-only.
- `.github/workflows/chromium-validation.yml`: Chromium validation; test-only.
- `.github/workflows/academic-document-validation.yml`, `.github/workflows/brochure-validation.yml`, `.github/workflows/navigation-smoke.yml`, and `.github/workflows/recovery-storage-validation.yml`: focused validation workflows.
- `.github/workflows/backup-teacher-d1.yml`: daily encrypted export of the teacher D1 database (90-day artifact), a small row-count manifest, a monthly release copy with those counts in the notes, and a failure issue. Restore steps: [docs/d1-backup-restore.md](docs/d1-backup-restore.md).
- `.github/workflows/check-d1-backup-age.yml`: weekly check of the last good D1 backup. Opens an issue past 36 hours, because GitHub stops a schedule after 60 days without activity.
- `.github/workflows/restore-drill-d1.yml`: restore drill. Runs every three months and on demand. Decrypts a backup (the latest daily one, or a monthly release copy), imports it into a temporary D1 database, compares row counts with the manifest, then deletes that database. Opens an issue on failure. Production is never touched.

## Security

Never commit application source archives, signing keystores, credentials, access tokens, or other secrets to this public repository. The private source checkout and publication credentials must remain in GitHub Actions secrets. Keep the source repository private; this public build repository is the intended free CI/build/publish path.
