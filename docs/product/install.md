# Install, upgrade and recover

The release targets **Obsidian desktop**. The current package was exercised on macOS with Obsidian 1.15.1. The inherited manifest minimum is a compatibility declaration. Other host versions and mobile platforms need their own checks.

## Start with a separate vault

1. Back up the vault. If **Spaced Repetition** already occupies `.obsidian/plugins/obsidian-spaced-repetition/`, stop and choose another vault. Both distributions use this directory and ID.
2. Open the [latest release](https://github.com/wangfrances513-hue/gaokao-obsidian-learning-tracker/releases/latest). Download the ZIP whose name starts with `gaokao-obsidian-learning-tracker-v`. GitHub's automatic source archives require a build.
3. Extract the three files directly into the following directory. Alternatively, download all three individual assets from the same release. Avoid an extra nested folder.

```text
<your vault>/.obsidian/plugins/obsidian-spaced-repetition/
    main.js
    manifest.json
    styles.css
```

4. In Obsidian, review the plugin source and trust settings. Enable **GAOKAO Learning Tracker** under Community plugins when you are ready. Earlier versions may appear as **Spaced Repetition**.
5. Reopen the vault and search the command palette for `GAOKAO: Open Today`. Follow the [first session](start.md). If a busy, partial or recovery message appears, resolve it first.

## Testing a source build

Use a [clean build](development.md) in a disposable vault with synthetic notes and a separate app profile. The source build keeps the public plugin ID and version string. Record the commit and the hashes of all three files to distinguish it from the release. Do not put the optional development tools in the plugin directory.

## Upgrade an existing GAOKAO installation

Wait until all writes finish and resolve any pending review in the version that created it. If recovery is uncertain, preserve the entire vault and investigate in a copy before changing versions. Close Obsidian and preserve the entire vault, including the plugin directory, its current `data.json` and attachments. Match the checksums to the version you downloaded. The [published checksums for gaokao.3](../releases/0.1.0-rc.1-gaokao.3-artifacts.json) apply only to that release. On macOS run `shasum -a 256 main.js manifest.json styles.css` in the extracted directory.

Replace only the three release files together. Keep your data and settings. After reopening, verify the commands, an existing record, its current review state and a source link. An installation managed by a separate pinned release process must use that process instead.

**Do not use Update all or an upstream update for this plugin ID.** An upstream package can replace this fork even when the displayed version differs. This repository cannot intercept those updates.

## Recover safely

If loading or validation fails, stop writing. Preserve the latest notes and history, close the app and check for pending work. Restore the previously matched three files only when the data format is compatible. Never replace newer learning records with an old sample or an older backup just to make the plugin load. For a suspected migration conflict, test in a copy and [report the issue](https://github.com/wangfrances513-hue/gaokao-obsidian-learning-tracker/issues) with synthetic steps.

[Overview](../../README.md)
