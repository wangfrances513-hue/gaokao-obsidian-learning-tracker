# Build and test

This independent distribution retains the upstream plugin ID and MIT license. The repository includes inherited flashcard and note-review code. The GAOKAO routes are implemented in [src/gaokao](../../src/gaokao/).

## Reproduce the release

Use a clean checkout of the intended tag with Node.js and pnpm. Keep the lockfile and install dependencies inside the checkout. A dependency tree symlinked from another project can change module paths in the bundle.

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit --skipLibCheck
pnpm exec jest --runInBand
node esbuild.config.mjs production
```

The build produces `build/main.js` and updates `styles.css`. Pair them with the root `manifest.json`. A release ZIP contains these three files at its root. Exclude local state, source maps, vault contents, hidden files, credentials and original evidence. Compare hashes with the [release record](../releases/0.1.0-rc.1-gaokao.3-artifacts.json).

## Where to start

| Concern | Entry point |
| --- | --- |
| Template and identity checks | [workflow](../../src/gaokao/workflow.ts), [intake matching](../../src/gaokao/intake-identity.ts), [capture plan](../../src/gaokao/capture-plan.ts) |
| Review decisions | [review flow](../../src/gaokao/review-flow.ts), [presentation](../../src/gaokao/review-presentation.ts) |
| Queues and persistence | [Today](../../src/gaokao/today-manager.ts), [data manager](../../src/data/data-manager.ts) |
| Native reading | [Reader](../../src/ui/reading.ts), [index search](../../src/ui/reader-navigation.ts), [source tabs](../../src/ui/source-page.ts) |

Use a disposable vault for host tests. Check a fresh Today open and refresh, an interrupted write, an empty queue and duplicate capture. For independent review inspect the first visible frame, the title, keyboard focus, accessibility text and previously opened sources.

## Reporting issues

Use [this distribution's issue tracker](https://github.com/wangfrances513-hue/gaokao-obsidian-learning-tracker/issues) for GAOKAO problems. Include the host version, plugin version, expected behavior, observed behavior and a minimal synthetic note. Redact personal paths and attachments. Do not attach your actual history or a complete vault.

[License](../../LICENSE) · [Overview](../../README.md)
