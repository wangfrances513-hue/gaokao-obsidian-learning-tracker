![GAOKAO Learning Tracker for Obsidian. From a source to an independent attempt.](docs/product/media/tracker.svg)

# GAOKAO Learning Tracker

Part of the [Recall Trail](https://wangfrances513-hue.github.io/recall-trail-overview/) family, this standalone Obsidian plugin is designed for students preparing for China’s national college entrance exam (Gaokao).

Turn a worked example into a question you can try again. Keep the original page, attempt the problem without seeing the solution, and check whether you can use the same idea on another task.

[**Download v0.1.0-rc.1-gaokao.3**](https://github.com/wangfrances513-hue/gaokao-obsidian-learning-tracker/releases/tag/v0.1.0-rc.1-gaokao.3) · [Get started](docs/product/start.md) · [Explore 12 examples](docs/product/examples/README.md) · [Release notes](docs/releases/0.1.0-rc.1-gaokao.3.md) · [MIT license](LICENSE)

**Obsidian plugin** · **Six subjects** · **18 templates** · **Local Markdown and attachments**

> **Before installing**
>
> This independent fork shares its plugin ID with Spaced Repetition. Use a separate vault if you already run the upstream plugin. Avoid **Update all** and upstream upgrades for this ID. [Safe installation and recovery](docs/product/install.md)

**Building from source?** This checkout includes additional checks for missing material, answer leakage, PDF page selection and interrupted review writes. The download above still points to the published release. See [build and test](docs/product/development.md) for the differences and the optional offline material checks.

## A study session in practice

Suppose a worked example asks for the minimum of a quadratic on a closed interval. You want to remember how to choose the right case, even if the numbers change.

1. **Keep the source.** Create a learning note or capture the original image. Identify the exercise and keep the worked solution separate from the question.
2. **Try it on paper.** Use Today to start the appropriate round. During an independent attempt, the plugin presents the prepared prompt or recall cues.
3. **Check transfer.** Try another interval. Record what you actually did and the result you checked. Today uses the existing schedule to bring work back.

[Walk through the quadratic example](docs/product/examples/moving-vertex.md) · [Prepare a note](docs/product/note-format.md)

### Read one section at a time

![The native Reader showing the moving vertex exercise and its section controls](docs/product/media/reader.png)

The Reader opens beside your Markdown workflow. Follow a source link, compare references in a split, or return to the original note. Use the protected review surface for independent work. Source pages may contain solutions.

### Decide what to do next

![Today in an isolated Obsidian vault with no due reviews and three optional study items](docs/product/media/today.png)

Today separates due reviews from optional, unscheduled study. The recommended minimum is a subset of the due list. A refresh that fails or returns partial data cannot confirm an empty queue.

_Actual Obsidian desktop captures with synthetic material. The documentation is in English. Several controls, folder conventions and subject labels are in Chinese._

## How review works

![R1 confirms the source, R2 shows the prompt, R3 shows cues, R4 tests transfer, and R5 verifies the result. Good or Easy at R2 or R3 goes to R5.](docs/product/media/rounds.svg)

You can leave ratings blank. Only a confirmed round completion advances the workflow. A history entry by itself leaves the round unchanged. [Review rules and recovery](docs/product/review.md)

## What comes with the plugin?

| You want to…                                                        | What to use                                                                                                                                                    |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Study your own material                                             | Bring a note, a page reference or selected PNG/JPEG images. Capture starts with an explicit choice.                                                            |
| Review mathematics, physics, chemistry, biology, English or Chinese | Use the six built-in subject routes and [template guide](docs/product/templates.md). The method can also serve coursework within those subjects.               |
| Ask GPT to plan a study session                                     | Use the optional [assistant prompt and session guide](docs/product/assistant.md) with material you choose to share. The plugin has no built-in GPT connection. |
| Import a Downloads folder or generate assignments from any PDF      | These actions require a separate intake and teaching workflow. The plugin does not monitor folders, perform OCR or ship a private course library.              |

## Documentation

- **Set up** · [Installation, upgrades and rollback](docs/product/install.md) · [First session](docs/product/start.md)
- **Prepare** · [Image capture](docs/product/images.md) · [Note structure](docs/product/note-format.md) · [Subject examples](docs/product/examples/README.md)
- **Maintain** · [Build and test](docs/product/development.md) · [Changes](docs/docs/changelog.md) · [Contributing](docs/docs/en/contributing.md) · [Report an issue](https://github.com/wangfrances513-hue/gaokao-obsidian-learning-tracker/issues)

## Project and privacy

Your vault holds the learning notes, images and history. Publishing this repository does not publish your vault. Check the settings of any sync service, third-party plugin or assistant you use separately. Never post a personal vault or a real `data.json` in an issue.

GAOKAO Learning Tracker is an independent distribution derived from [Obsidian Spaced Repetition](https://github.com/st3v3nmw/obsidian-spaced-repetition). The original authors retain their [MIT attribution](LICENSE). [Upstream documentation](https://stephenmwangi.com/obsidian-spaced-repetition/) covers inherited flashcard and note review features. Use this repository's releases and guides for the GAOKAO workflow.
