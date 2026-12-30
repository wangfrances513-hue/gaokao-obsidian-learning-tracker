import { TFile } from "obsidian";

import {
    planRoundPresentation,
    practiceText,
    RoundPresentation,
} from "src/gaokao/review-presentation";

jest.mock("obsidian", () => ({ TFile: class MockTFile {} }));

const note = (prompt: string, source = "Book A") =>
    [
        "# Reading",
        "## Source",
        source,
        "## Prompt",
        prompt,
        "## Cues",
        "- word",
        "- clause",
        "- register",
    ].join("\n");

test.each([
    ["Listen to the conversation. Which event happened first?", false],
    ["现在请听下面一段录音，选择地点。", false],
    ["阅读对话，概括谈话内容。甲：今天下雨。乙：带伞吧。", true],
    ["给句子“请听录音”中的动词画上横线。", true],
] as const)(
    "an independent text surface preserves reading and requires playable input %#",
    (task, ready) => {
        expect(practiceText(note(task), "Reading", "R2")).toBe(ready ? task : null);
        expect(practiceText(note(task), "Reading", "R3")).toBe("- word\n- clause\n- register");
    },
);

test("an answer-bearing source stays folded without losing the question", () => {
    const text = note("Compare the two values.", "Paper 1. Correct answer (C)");
    const folded = planRoundPresentation(text, "Reading", "R2");
    if (folded.ok === false) throw new Error(folded.issue);
    expect(folded.plan.openLines).not.toContain(folded.plan.sections[0].line);
    expect(practiceText(text, "Reading", "R2")).toBe("Compare the two values.");
});

function setup() {
    const file = Object.assign(new TFile(), { basename: "Reading", path: "Book/Reading.md" });
    const text = note("Compare the two values.");
    const leaf = {};
    const read = jest.fn(() => Promise.resolve(text));
    const app = { workspace: { activeLeaf: leaf }, vault: { read } };
    const presentation = new RoundPresentation(app as never);
    const host = {
        leaf,
        current: () => true,
        onLeave: jest.fn(),
        show: jest.fn(() => ({ isConnected: true })),
    };
    return {
        file,
        read,
        presentation,
        host,
        open: () =>
            presentation.openPractice(
                host as never,
                file,
                text,
                "book",
                "cycle",
                "R2",
                async () => {},
            ),
    };
}

test("an old projection cannot become visible after the source changes during preparation", async () => {
    const { open, host, read } = setup();
    read.mockResolvedValue(note("Compare the three values."));
    await expect(open()).rejects.toThrow();
    expect(host.show).not.toHaveBeenCalled();
});

test("a moved file with identical contents cannot inherit the open session", async () => {
    const { file, open, presentation } = setup();
    await open();
    await presentation.assertReady("book", "cycle", "R2");
    file.path = "Another/Reading.md";
    await expect(presentation.assertReady("book", "cycle", "R2")).rejects.toThrow();
});
