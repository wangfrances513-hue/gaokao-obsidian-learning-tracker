import { createHash, webcrypto } from "node:crypto";
import { renderMath, TFile } from "obsidian";

import { paperSurface } from "src/gaokao/practice-surface";
import { RoundPresentation } from "src/gaokao/review-presentation";

jest.mock("obsidian", () => ({
    TFile: class {},
    renderMath: jest.fn((text: string) =>
        Object.assign(document.createElement("span"), { textContent: text }),
    ),
    finishRenderMath: jest.fn(),
    loadMathJax: jest.fn(),
}));

type Round = "R2" | "R3";
// Invented exam fragments. A string specifies the only permitted change to the prompt.
type Case = [Round, string, boolean | string];
const cases = [
    ...(require("./independent-contract.json") as Case[]),
    ...(require("./material-projection.json") as Case[]),
];
const bitmap = jest.fn(() => Promise.resolve({ close() {} }));
// A single-pixel PNG generated for these tests.
const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwitoCAAICAUGe2zWHAAAAAElFTkSuQmCC",
    "base64",
);

beforeAll(() => {
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
    Object.assign(globalThis, { createImageBitmap: bitmap });
    Object.assign(URL, { createObjectURL: () => "blob:synthetic", revokeObjectURL: jest.fn() });
    Object.assign(HTMLElement.prototype, {
        createDiv(this: HTMLElement, cls: string) {
            return this.appendChild(
                Object.assign(document.createElement("div"), { className: cls }),
            );
        },
        createEl(this: HTMLElement, tag: string, opts: { text?: string; cls?: string }) {
            return this.appendChild(
                Object.assign(document.createElement(tag), {
                    className: opts.cls ?? "",
                    textContent: opts.text ?? "",
                }),
            );
        },
        showModal(this: HTMLDialogElement) {
            this.setAttribute("open", "");
        },
        close(this: HTMLDialogElement) {
            this.removeAttribute("open");
        },
    });
});

async function present(
    round: Round,
    task: string,
    expected: boolean | string,
    title = "PRIVATE",
    bytes = png,
) {
    document.title = "SHELL";
    const leaf = { view: { containerEl: document.body } };
    const events = { on: jest.fn(), offref: jest.fn() };
    const note = [
        "---",
        "subject: 数学",
        "---",
        "# " + title,
        "## Source",
        "[[SECRET.pdf]]",
        "## Prompt",
        round === "R2" ? task : "SECRET",
        "## Cues",
        round === "R3" ? task : "- SECRET\n- b\n- c",
        "## Detailed Solution",
        "SECRET",
    ].join("\n");
    const app = {
        workspace: {
            ...events,
            activeLeaf: leaf,
            iterateAllLeaves: (f: (l: unknown) => void) => f(leaf),
        },
        metadataCache: events,
        vault: {
            ...events,
            read: () => Promise.resolve(note),
            getAbstractFileByPath: (path: string) => Object.assign(new TFile(), { path }),
            readBinary: () => Promise.resolve(Uint8Array.from(bytes).buffer),
        },
    };
    const file = Object.assign(new TFile(), { basename: title, path: title + ".md" });
    const host = paperSurface(app as never, leaf as never, round, () => true, jest.fn());
    const presentation = new RoundPresentation(app as never);
    const dialog = document.querySelector("dialog");
    const initial = dialog.outerHTML;
    const attempt = jest.fn(() => Promise.resolve());
    try {
        expect(dialog.querySelector(".gt-material, .gt-footer")).toBeNull();
        const opened = presentation.openPractice(host, file, note, "mock", "cycle", round, attempt);
        expect(dialog.outerHTML).toEqual(initial);
        if (expected) {
            await opened;
            await presentation.assertReady("mock", "cycle", round);
            const visible = expected === true ? task : expected;
            expect(dialog.querySelector(".gt-material")?.textContent).toEqual(
                visible.replace(/!\[\[.*?\]\]/g, "").replace(/\$/g, ""),
            );
            expect(dialog.querySelector(".gt-footer button:enabled")).not.toBeNull();
            if (visible.includes("![[")) {
                const img = dialog.querySelector("img");
                expect(img.alt).toBe("题图 1");
                expect(img.src).toBe("blob:synthetic");
            }
        } else {
            await expect(opened).rejects.toThrow();
            expect(dialog.outerHTML).toEqual(initial);
            await expect(presentation.assertReady("mock", "cycle", round)).rejects.toThrow();
        }
        expect(document.title).toBe("独立作答");
        expect(dialog.getAttribute("aria-label")).toBe("独立作答");
        expect(dialog.outerHTML).not.toContain(title);
        expect(dialog.outerHTML).not.toMatch(/SECRET|重点任务|资源\/图片|href=|title=/);
        expect(attempt).not.toHaveBeenCalled();
    } finally {
        host.close();
        presentation.dispose();
    }
    expect(document.title).toBe("SHELL");
    expect(document.querySelector("dialog")).toBeNull();
}

test.each(cases)("visible %s material %#", async (round, text, expected) => {
    await present(round, text, expected);
    if (!expected)
        await present(round, round === "R2" ? "求解析式。" : "- 定义\n- 条件\n- 操作", true);
});

test.each(["正确选项（B）", "Correct answer (C)", "本题选甲", "【参考选项】D"])(
    "title withheld %s",
    async (title) => {
        await present("R2", "选择合适的词。", false, title);
    },
);

test.each(["aria-label", "aria-description", "alt", "title", "href", "text"])(
    "rendered %s cannot disclose an answer",
    async (name) => {
        const math = document.createElement("span");
        if (name === "text") math.textContent = "答案为乙";
        else math.setAttribute(name, "正确选项（D）");
        jest.mocked(renderMath).mockReturnValueOnce(math);
        await present("R2", "求 $x$。", false);
        await present("R2", "求 $x$。", true);
    },
);

test("only selected, verified diagrams with neutral labels can be displayed", async () => {
    const prompt = (data: Buffer, folder = "数学") =>
        "如图求斜率。![[资源/图片/" +
        folder +
        "/2026/12/" +
        createHash("sha256").update(data).digest("hex") +
        ".png]]";
    const invalid = Buffer.from("not a PNG");
    bitmap.mockClear();
    await present("R2", prompt(invalid), false, "PRIVATE", invalid);
    await present("R2", prompt(png, "英语"), false);
    await present("R2", prompt(png, "数学/正确选项（B）"), false);
    await present("R2", prompt(png, "数学/试卷｜甲"), false);
    await present("R2", prompt(png, "数学/.."), false);
    expect(bitmap).not.toHaveBeenCalled();
    await present("R2", prompt(png), true);
    expect(bitmap).toHaveBeenCalledTimes(2);
    await present("R2", prompt(png).replace(".png", ".jpg"), false);
    expect(bitmap).toHaveBeenCalledTimes(2);
    bitmap.mockRejectedValueOnce(new Error("damaged bitmap"));
    await present("R2", prompt(png), false);
    expect(bitmap).toHaveBeenCalledTimes(3);
});
