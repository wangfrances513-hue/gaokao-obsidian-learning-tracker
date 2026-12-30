# Write a reviewable note

Use a [subject template](templates.md) to create the file. Keep the plugin-generated YAML, identity, existing review tags, links and scheduling fields. Do not copy another note's ID. Keep one H1 identical to the filename without `.md`. Place only blank lines before the first H2.

Use the following ten H2 headings once, in order. Use bold labels inside sections instead of adding deeper headings.

| Heading           | What belongs here                                                          |
| ----------------- | -------------------------------------------------------------------------- |
| Source            | A neutral, specific reference to a source, edition, page and question.     |
| Prompt            | The complete answer-free task, including conditions and necessary figures. |
| Cues              | Three to five short bullet lines for recall, each at most 80 characters.   |
| Core Idea         | The central concept, relationship or recognition signal.                   |
| Error Boundaries  | Assumptions, exceptions and any actually observed error.                   |
| Solution Skeleton | Decisions and steps in order.                                              |
| Original Evidence | Original images, actual image digests and preserved attempts.              |
| Detailed Solution | Checked reasoning. Distinguish a published key from your own derivation.   |
| Deep Dive         | An optional alternative explanation or derivation.                         |
| Variant Pool      | A source for a new task or an explicitly labeled self-check.               |

## Identify the material

Keep each paper's order, version, electronic page, exercise number and subpart. Track those positions even if two papers reuse an exercise. Reuse a learning note only after checking the task, conditions and diagrams. A shared filename, file hash or page alone cannot identify a question.

For a mixed batch, identify the subject of each task before choosing its template. Keep the source, the independent copy and the answer evidence separate. Inspect adjacent pages, captions, handwritten marks and any listening interval. If two editions give different conditions, use the exact edition or pause that item.

## Before independent work

Keep the source free of embeds and spoilers. Use plain text or supported formulas in the prompt. Avoid links to worked solutions, HTML, fenced code, hidden coaching and guessed diagrams. Put original screenshots and annotations in Original Evidence. Follow the [capture guide](images.md) for figures.

Review the complete task against the original before using it. Include any shared passage, experimental observations, labels and alternatives. Put grading marks, responses and explanations in a separate section. A scientific observation can be part of a question even when the same sentence would reveal a result after a question. Check the role of each passage yourself. Wording alone cannot establish who wrote it or whether it is safe.

The R2 paper surface cannot play a recording. Use a verified excerpt in a [separate listening exercise](development.md#checking-a-reviewed-selection) when playback is essential. A printed dialogue can still be used as text.

Write one cue per line beginning with `- `. Use short keywords without a result or explanation. A learner should still have to retrieve the reasoning. Leave unknown sections empty. A sample heading or placeholder is insufficient preparation for review.

The source build checks for common answer labels, coaching, unsupported embeds and missing diagrams. Keep every restriction in the question. For example, “find only the positive root” changes the task. A final reminder may be omitted only when the reader recognizes it as nonessential. An ambiguous instruction pauses the attempt.

For a required diagram, use a verified, unmarked question image in Prompt or transcribe all the necessary facts from the original. A statement such as “see the figure” supplies no conditions on its own. Check the image itself even when its digest matches. A file check cannot establish that the picture is complete or answer-free.

## Copy into Obsidian

Use the built-in Markdown editor or a plain-text editor. Copy only the body inside the example's code block, without the surrounding fence. Retain the frontmatter created for the target note. Match the H1 to its actual filename, replace synthetic material with your own source, and run `GAOKAO: Validate current note`. Inspect what a learner will actually see before starting the round.

[Blank template](template.md) · [Worked examples](examples/README.md) · [Review rules](review.md)
