# Capture images without losing the source

Use `GAOKAO: Capture image evidence` for local JPEG or PNG files. Selecting a file for storage is separate from sharing it with an assistant. The plugin does not upload your images to GPT.

1. Keep the source name, edition, page, diagram legend, units, options and question number. Include enough surrounding context to disambiguate a cropped item. Remove private details from a copy before selecting it. Image metadata such as EXIF may remain.
2. Select the ordered images belonging to one item. Each file must be no larger than 25 MiB. The plugin checks the file's contents. Renaming an unsupported file will not convert it.
3. Choose a subject, template, neutral title and any required linked concept. Use the optional position field to distinguish two questions on one sheet. A useful label is `Workbook A · page 12 · exercise 3(b)`.
4. Read the preview. Confirm which attachments will be stored or reused, the target note and the enrollment choice. New captures are paused by default. Confirm only after checking the target.
5. Keep the complete source and its generated SHA-256 in Original Evidence. Prepare an answer-free Prompt separately. A marked-up image can be valuable evidence and still be unsuitable for a test.

## Common cases

| Situation | Action |
| --- | --- |
| A problem spans two pages | Select both images, in order, in one capture. |
| Two questions share an image | Use distinct positions or titles. An identical image alone does not identify a question. |
| Retrying an interrupted capture | Check the existing file and preview first. Exact matches can reuse the same identity and schedule. |
| A conflict or missing figure | Stop. Recover the source or correct the position. Never substitute a guessed figure or silently create another ID. |

For mathematics and science, preserve axes, signs and units. For language tasks, preserve the relevant passage, speaker, options and line references. Check for answers in margins and adjacent exercises.

[Writing rules](note-format.md) · [First session](start.md)
