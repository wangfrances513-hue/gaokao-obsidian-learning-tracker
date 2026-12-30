# Build and test

This independent distribution retains the upstream plugin ID and MIT license. The repository includes inherited flashcard and note-review code. The GAOKAO routes are implemented in [src/gaokao](../../src/gaokao/).

## Build this checkout

Use a clean checkout with Node.js 24 and pnpm 11. Keep the lockfile and install dependencies inside the checkout. A dependency tree symlinked from another project can change module paths in the bundle.

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm exec jest --runInBand
node esbuild.config.mjs production
```

The build produces `build/main.js` and updates `styles.css`. Pair them with the root `manifest.json`. A release ZIP contains these three files at its root. Exclude local state, source maps, vault contents, hidden files, credentials and original evidence. Keep a record of the source commit and the three build hashes.

For a byte comparison with the published package, check out the exact tag in the [release record](../releases/0.1.0-rc.1-gaokao.3-artifacts.json) and follow that tag's build instructions. This checkout pins the Obsidian SDK and checks its declarations. The published bundle predates the additional practice and PDF checks.

## Where to start

| Concern                      | Entry point                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Template and identity checks | [workflow](../../src/gaokao/workflow.ts), [intake matching](../../src/gaokao/intake-identity.ts), [capture plan](../../src/gaokao/capture-plan.ts)                |
| Review decisions             | [review flow](../../src/gaokao/review-flow.ts), [presentation](../../src/gaokao/review-presentation.ts), [material checks](../../src/gaokao/practice-material.ts) |
| Queues and persistence       | [Today](../../src/gaokao/today-manager.ts), [data manager](../../src/data/data-manager.ts)                                                                        |
| Native reading               | [Reader](../../src/ui/reading.ts), [index search](../../src/ui/reader-navigation.ts), [source tabs](../../src/ui/source-page.ts)                                  |

Use a disposable vault for host tests. Check a fresh Today open and refresh, an interrupted write, an empty queue and duplicate capture. For independent review inspect the first visible frame, the title, keyboard focus, accessibility text and previously opened sources.

## Check a prepared exercise offline

The optional [material checker](../../tools/verified_materials.py) is a read-only reference for an external A4 workflow. It runs from this checkout on macOS with Python 3.10+, Node.js 24, Core Graphics, `sips` and `afconvert`. The plugin requires none of these tools. Run the [synthetic examples](../../tools/test_verified_materials.py) from the repository root.

```sh
python3 -IB -m unittest discover -s tools -v
```

Pass `project(root, positions, **key)` a trusted local root, a list of previously reviewed positions and the exact `subject`, `path`, `version`, `question` and `part` strings. Use a separate entry for each occurrence. Each entry repeats the key and supplies these fields.

| Field                         | Meaning                                                                                                                                                                                         |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limits.independent`, `clean` | Explicit approval (`"yes"`) and the complete answer-free prompt.                                                                                                                                |
| `files`                       | Reviewed relative paths mapped to SHA-256 digests, including the source. Keep the reviewed pins separately from incoming material.                                                              |
| `source`, `evidence`          | List source and withheld references separately. Pin withheld files too. Register a selected attachment or exact PDF page only in `source`.                                                      |
| `clean_pages`, `media`        | Optional ordered lists of original `book.pdf#page=1` references and local image or audio paths. For listening, include `listening.track` with `listening.start` and `listening.end` in seconds. |
| `delivery_pdf`                | Optional byte-identical copy of a booklet whose filename starts with the subject and `｜`. Use a SHA-256 filename under the subject folder. Register the same page on both files.               |

Use only relative paths inside the trusted root. For example, `[page 1](<Books/Practice.pdf#page=1>)` must point to the selected page. Use the returned prompt as plain text. Explicit Markdown references to approved material become labels. The returned page and media locations and listening bounds are for the preparer. Inspect the indicated content and provide only the clean page, figure or excerpt to the learner. A valid file or time range cannot establish correspondence, legibility or the absence of answers. On any error, withhold the selection and check the source.

### Checking a reviewed selection

The preparer identifies the source and assembles the question. A reviewer checks the full prompt, shared text, exact edition and required files against the original, separately from the editable submission. Record every required dependency, including the precise track and interval for listening. A page label must agree with its link and the actual PDF. The tool decodes selected media and checks the files again before returning. A blank PDF page cannot supply a required diagram. A listening selection must contain a varying signal in at least one channel within the specified interval. Silence, a constant offset or a fragment without complete samples is insufficient. Listen to that exact interval and check the question against the recording. Signal variation alone cannot establish intelligibility or relevance.

Withheld evidence follows file contents across names. For the same file, specify a distinct page as `#page=2` or a nonoverlapping interval in seconds as `#t=1.5,3`. Intervals include the start and exclude the end. An unknown attachment identity cannot establish that the evidence is separate.

For a group of exercises, set `group` on each position. Store one digest per occurrence in a separate, reviewer-controlled record. Use independently checked values to call `group_digest` from the [checker](../../tools/verified_materials.py). Include all shared passages in `clean` in reading order. Supply optional fields exactly as reviewed. The following example assumes that `reviewed` contains the five identity fields, `group`, `clean`, `files` and any reviewed `clean_pages`, `media`, `listening` and `delivery_pdf`.

```python
# During review, keep this result outside the submitted positions.
requirement = group_digest(**reviewed)

# During selection, retrieve that pin using the trusted key and group.
selection = project(root, positions, **key, group=group, requirement=requirement)
```

Do not derive the requirement from the submitted row. Missing group information or a mismatched pin blocks a grouped selection. Existing ungrouped selections still work with their original manual review requirement. They cannot detect a reviewer choosing a different valid excerpt. A pin checks consistency with the reviewed selection. A mistake shared by the source and the reviewer still requires an independent check.

### Review write and recovery checks

Confirm the original subject, path, identity and schedule before and during the conditional write. The scheduler supplies exactly one candidate. A pending v2 receipt retains the original event ID and schedule. During the session, the plugin compares the confirmed subject and Markdown body again before writing. The body stays in memory. After a restart, v2 has no copy of that text. Check the original subject, exercise and exact pending receipt against your source. The recovery dialog checks that the note stays unchanged while you decide. If the schedule already landed, reconcile the existing event without scoring again. Test this sequence in a disposable vault, then reopen it with the previous build after recovery and compare the stored history.

The plugin checks the selected note and compares the stored history again after asynchronous reads. It cannot lock out another program editing both files. If a conflict is detected, stop and reconcile the saved note and plugin data before retrying. Evidence for a new R4 or R5 receipt must be later than the previous round at millisecond precision so that existing v2 readers can replay it.

## Reporting issues

Use [this distribution's issue tracker](https://github.com/wangfrances513-hue/gaokao-obsidian-learning-tracker/issues) for GAOKAO problems. Include the host version, plugin version, expected behavior, observed behavior and a minimal synthetic note. Redact personal paths and attachments. Do not attach your actual history or a complete vault.

[License](../../LICENSE) · [Overview](../../README.md)
