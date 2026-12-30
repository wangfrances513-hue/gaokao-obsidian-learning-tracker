# Review rounds and recovery

![The default five rounds and the optional shortcut from R2 or R3 to R5](media/rounds.svg)

## Choose today's work

Open `GAOKAO: Open Today`. Start with a due review. If you only have a short session, choose from the suggested minimum. These items already count toward the total due. Optional study is separate. An item that was captured as paused needs a separate enrollment decision.

A snapshot reads the current registry and checks identity and schedule state. It indexes learning events once for that read. A new read builds a fresh index. If a write is pending or the source changes during refresh, wait for the current operation and refresh again.

## Complete one round at a time

| Round         | What to do                                               | Before confirming                                                                      |
| ------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| R1 · Confirm  | Identify the subject, learning target and source.        | Verify the linked material is readable and the original has been preserved.            |
| R2 · Attempt  | Work from the answer-free Prompt.                        | Attempt it independently before looking at the solution.                               |
| R3 · Recall   | Reconstruct the reasoning from three to five short Cues. | Mark where recall broke down.                                                          |
| R4 · Transfer | Try a different problem using the same underlying idea.  | Give the real source, position and time of the attempt. Do not reuse a previous event. |
| R5 · Verify   | Check the skill in an isolated task or mixed paper.      | Check the actual result. A failed attempt is still useful evidence.                    |

The ordinary Reader lets you navigate to solutions. For independent practice, start the corresponding round from Today. R2 and R3 have a restricted display. If another window, missing figure, ambiguous reference or changed note prevents a safe display, resolve that condition before trying again.

### Hand off a review

For help with a due item, use one current Today list. Keep its order when filtering subjects. Match the exact note, subject, round and cycle again before starting. If an item changes, refresh and reselect it. A partial read or a missing subject cannot establish an empty queue.

For R2, share only the displayed question and its required clean figures. For R3, use the existing cues verbatim. Keep the original page, filenames, annotations, earlier explanations and new hints out of both attempts. The source build checks the prepared text and rendered math before showing them. If the display pauses, exit and check the material privately. Reopen the round after correcting the cause.

## Ratings and timing

R1 always proceeds to R2. Without a rating, the default path goes from R2 to R3 to R4 to R5. Good or Easy at R2 or R3 moves directly to R5. Again or Hard keeps the default next round. R5 stays at R5 for later checks. The scheduler owns the next due date. If the target, subject, cycle or schedule changes while you are confirming a result, return to Today and verify the current item.

R4 and R5 require a new real attempt in the relevant cycle. Give a specific exercise reference and the actual time of the attempt, including the time zone. Check the calendar date. The attempt must follow the previous round and cannot be in the future. For mixed verification, confirm a real whole-paper time limit and no advance method cue. For isolated verification, confirm the conditions of the dedicated task. Only an explicit R5 isolated speed check accepts elapsed minutes for a single item. Never infer a whole-paper score from it.

## When something goes wrong

- **A click seems to do nothing.** Check the receipt and recent events before retrying. A saved history entry alone does not advance a round.
- **The note has changed.** Reopen Today and match the current item, cycle and round. Do not reuse a stale action.
- **A write was interrupted.** Preserve the latest state. Follow the pending recovery prompt. If the schedule was already saved, finish only the pending record with its original ID. If the recorded and current schedule cannot be reconciled, stop and use a backup copy for diagnosis.
- **Recovery asks for the original subject.** A saved v2 receipt does not contain the subject. After a restart, check the original activity, note, time and subject before choosing. Cancel if any detail is uncertain. Selecting a different subject leaves the submission pending.
- **A page appears wrong.** Check the PDF page control against the visible page. Printed numbers and electronic page numbers may differ. A narrow split can show several pages. The source build can retry once in the same PDF tab. Scrolling or changing tabs ends automatic correction. If the location remains unconfirmed, verify the electronic page and exercise boundary manually.

[Installation and recovery](install.md) · [Back to the guide](start.md)
