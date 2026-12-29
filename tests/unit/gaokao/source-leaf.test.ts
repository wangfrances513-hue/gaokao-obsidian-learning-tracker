import { App, Notice, TFile, Workspace, WorkspaceLeaf, WorkspaceTabs } from "obsidian";

import { openPage, sourceLeaf } from "src/ui/source-page";

jest.mock("obsidian", () => ({ WorkspaceTabs: class {}, Notice: jest.fn() }));
function fixture(index: number) {
    const group = new WorkspaceTabs();
    const notes = Array.from({ length: 4 }, () => ({ parent: group }) as WorkspaceLeaf);
    const reader = notes[index];
    const tab = { parent: group };
    const w = {
        activeLeaf: reader,
        createLeafInParent: jest.fn(() => tab),
        getLeaf: jest.fn(),
        iterateAllLeaves: (fn: (leaf: WorkspaceLeaf) => void) =>
            [{ parent: new WorkspaceTabs() } as WorkspaceLeaf, ...notes].forEach(fn),
    };
    return { w, group, reader, tab, use: () => sourceLeaf(w as unknown as Workspace, reader) };
}
test.each([0, 1, 3])("new PDF before active reader at group offset %i", (i) => {
    const { w, group, tab, use } = fixture(i);
    expect(use()).toBe(tab);
    expect(w.createLeafInParent).toHaveBeenCalledWith(group, i);
    expect(w.getLeaf).not.toHaveBeenCalled();
});
test("ignore an obsolete action", () => {
    const { w, use } = fixture(2);
    w.activeLeaf = null;
    expect(use()).toBeUndefined();
    expect(w.createLeafInParent).not.toHaveBeenCalled();
    expect(w.getLeaf).not.toHaveBeenCalled();
});
test.each(["unknown", "detached", "legacy"])("native fallback for %s", (mode) => {
    const { w, reader, use } = fixture(1);
    const create = w.createLeafInParent;
    if (mode === "unknown") reader.parent = null;
    if (mode === "detached") w.iterateAllLeaves = () => {};
    if (mode === "legacy") w.createLeafInParent = undefined;
    use();
    expect(create).not.toHaveBeenCalled();
    expect(w.getLeaf).toHaveBeenCalledWith("tab");
});
test("a pending source cannot reactivate itself after the user switches", async () => {
    const file = { path: "source.pdf" } as TFile;
    const cancel = new AbortController();
    const openFile = jest.fn(() => {
        w.activeLeaf = null;
        changed(null);
        return Promise.resolve();
    });
    const dest = {
        view: { containerEl: { ownerDocument: new EventTarget() } },
        openFile,
    } as unknown as WorkspaceLeaf;
    let changed: (leaf: WorkspaceLeaf) => void;
    const w = {
        activeLeaf: dest,
        on: (_: string, fn: typeof changed) => {
            changed = fn;
            return "subscription";
        },
        offref: jest.fn(),
    };
    await openPage({ workspace: w } as unknown as App, dest, file, "page=201", () => true, cancel);
    expect(openFile).toHaveBeenCalledWith(file, {
        active: false,
        eState: { subpath: "#page=201" },
    });
    expect(w.activeLeaf).toBeNull();
    expect(cancel.signal.aborted).toBe(true);
    expect(w.offref).toHaveBeenCalledTimes(1);
    expect(w.offref).toHaveBeenCalledWith("subscription");
});

// PDF.js can retain page 7 while both 6 and 7 are fully visible.
function shortPage() {
    const file = { path: "test.pdf" } as TFile;
    const panel = document.createElement("div");
    document.body.appendChild(panel);
    panel.innerHTML =
        '<input class="pdf-page-input" value="7"><div class="pdf-viewer-container">' +
        '<div class="page" data-page-number="6"><canvas></canvas></div></div>';
    const box = panel.querySelector<HTMLElement>(".pdf-viewer-container");
    const sheet = panel.querySelector<HTMLElement>(".page");
    const canvas = panel.querySelector("canvas");
    const input = panel.querySelector("input");
    Object.defineProperty(sheet, "clientHeight", { value: 209 });
    const scroll = jest.fn();
    sheet.scrollIntoView = scroll;
    panel.getBoundingClientRect = () => new DOMRect(0, 0, 320, 840);
    canvas.getBoundingClientRect = () => new DOMRect(0, 373, 318, 209);
    const native = { container: box, pagesCount: 84, currentPageNumber: 7 };
    const view = {
        containerEl: panel,
        getViewType: () => "pdf",
        viewer: { child: { pdfViewer: { pdfViewer: native } } },
    };
    const leaf = { view, openFile: jest.fn(async () => {}) } as unknown as WorkspaceLeaf;
    const workspace = {
        activeLeaf: leaf,
        on: jest.fn(),
        offref: jest.fn(),
        getActiveFile: () => file,
    };
    const cancel = new AbortController();
    const run = () =>
        openPage({ workspace } as unknown as App, leaf, file, "page=6", () => true, cancel);
    return { run, input, native, canvas, scroll, workspace, view };
}

describe("short native PDF pages", () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });
    afterEach(() => {
        document.body.replaceChildren();
        jest.clearAllMocks();
        jest.useRealTimers();
    });

    test("select the native page once and wait for an independent toolbar update", async () => {
        const x = shortPage();
        const task = x.run();
        await jest.advanceTimersByTimeAsync(600);
        expect(x.native.currentPageNumber).toBe(6);
        expect(x.input.value).toBe("7");
        x.input.value = "6";
        await jest.advanceTimersByTimeAsync(5300);
        await task;
        expect(Notice).not.toHaveBeenCalled();
        expect(x.scroll).not.toHaveBeenCalled();
    });

    test.each(["field", "canvas", "stale"])("require confirmation from %s", async (mode) => {
        const x = shortPage();
        const task = x.run();
        await jest.advanceTimersByTimeAsync(600);
        if (mode !== "field") x.input.value = "6";
        if (mode === "canvas") x.canvas.width = 0;
        if (mode === "stale") x.native.currentPageNumber = 7;
        await jest.advanceTimersByTimeAsync(5000);
        await task;
        expect(Notice).toHaveBeenCalledTimes(1);
        if (mode === "stale") expect(x.native.currentPageNumber).toBe(7);
    });

    test.each(["wheel", "pointerdown", "touchstart", "keydown"])(
        "stop before user %s",
        async (event) => {
            const x = shortPage();
            const task = x.run();
            await jest.advanceTimersByTimeAsync(300);
            document.dispatchEvent(new Event(event));
            await jest.advanceTimersByTimeAsync(1000);
            await task;
            expect(x.native.currentPageNumber).toBe(7);
            expect(x.scroll).not.toHaveBeenCalled();
            expect(x.workspace.offref).toHaveBeenCalledTimes(1);
        },
    );

    test("a foreign viewer cannot be used for correction", async () => {
        const x = shortPage();
        x.native.container = document.createElement("div");
        const task = x.run();
        await jest.advanceTimersByTimeAsync(5300);
        await task;
        expect(x.native.currentPageNumber).toBe(7);
        expect(x.scroll).toHaveBeenCalledTimes(1);
        expect(Notice).toHaveBeenCalledTimes(1);
    });
});
