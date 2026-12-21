import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
    planRoundPresentation,
    practiceText,
    ROUND_SECTIONS,
} from "src/gaokao/review-presentation";
import { GAOKAO_NOTE_TEMPLATES } from "src/gaokao/workflow";

jest.mock("obsidian", () => ({ MarkdownView: class {}, TFile: class {} }));

const folder = join(__dirname, "../../../docs/product/examples");
const examples = readdirSync(folder).filter((n) => n.endsWith(".md") && n !== "README.md");

test("every subject has an English example and every example has a real template", () => {
    const subjects = examples.map((name) => {
        const text = readFileSync(join(folder, name), "utf8");
        const template = GAOKAO_NOTE_TEMPLATES.find((t) => text.includes("`" + t.id + "`"));
        if (!template) throw new Error("Unknown template in " + name);
        return template.subject;
    });
    expect(new Set(subjects)).toEqual(new Set(GAOKAO_NOTE_TEMPLATES.map((t) => t.subject)));
});

test.each(examples)("%s supplies only the intended text in protected rounds", (name) => {
    const markdown = readFileSync(join(folder, name), "utf8");
    const body = markdown.split("```markdown\n")[1].split("\n```")[0];
    const title = body.split("\n")[0].slice(2);
    expect(title).toEqual(markdown.split("\n")[0].slice(2));
    for (const round of ["R2", "R3"] as const) {
        const plan = planRoundPresentation(body, title, round, true);
        if (plan.ok === false) throw new Error(plan.issue);
        expect(plan.plan.sections.map((s) => s.name)).toEqual(ROUND_SECTIONS);
        const header = round === "R2" ? "Prompt" : "Cues";
        const expected = body
            .split("## " + header + "\n")[1]
            .split("\n## ")[0]
            .trim();
        expect(expected).not.toHaveLength(0);
        expect(practiceText(body, title, round)?.trim()).toEqual(expected);
    }
});
