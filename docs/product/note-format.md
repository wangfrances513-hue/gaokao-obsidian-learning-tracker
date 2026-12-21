# Write a reviewable note

Use a [subject template](templates.md) to create the file. Keep the plugin-generated YAML, identity, existing review tags, links and scheduling fields. Do not copy another note's ID. Keep one H1 identical to the filename without `.md`. Place only blank lines before the first H2.

Use the following ten H2 headings once, in order. Use bold labels inside sections instead of adding deeper headings.

| Heading | What belongs here |
| --- | --- |
| Source | A neutral, specific reference to a source, edition, page and question. |
| Prompt | The complete answer-free task, including conditions and necessary figures. |
| Cues | Three to five short bullet lines for recall, each at most 80 characters. |
| Core Idea | The central concept, relationship or recognition signal. |
| Error Boundaries | Assumptions, exceptions and any actually observed error. |
| Solution Skeleton | Decisions and steps in order. |
| Original Evidence | Original images, actual image digests and preserved attempts. |
| Detailed Solution | Checked reasoning. Distinguish a published key from your own derivation. |
| Deep Dive | An optional alternative explanation or derivation. |
| Variant Pool | A source for a new task or an explicitly labeled self-check. |

## Before independent work

Keep the source free of embeds and spoilers. Use plain text or supported formulas in the prompt. Avoid links to worked solutions, HTML, fenced code, hidden coaching and guessed diagrams. Put original screenshots and annotations in Original Evidence. Follow the [capture guide](images.md) for figures.

Write one cue per line beginning with `- `. Use short keywords without a result or explanation. A learner should still have to retrieve the reasoning. Leave unknown sections empty. A sample heading or placeholder is insufficient preparation for review.

## Copy into Obsidian

Use the built-in Markdown editor or a plain-text editor. Copy only the body inside the example's code block, without the surrounding fence. Retain the frontmatter created for the target note. Match the H1 to its actual filename, replace synthetic material with your own source, and run `GAOKAO: Validate current note`. Inspect what a learner will actually see before starting the round.

[Blank template](template.md) · [Worked examples](examples/README.md) · [Review rules](review.md)
