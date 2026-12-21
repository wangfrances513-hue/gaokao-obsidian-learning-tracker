import { App, TFile, Workspace, WorkspaceLeaf, WorkspaceTabs } from "obsidian";
import { openPage, sourceLeaf } from "src/ui/source-page";

jest.mock("obsidian", () => ({ WorkspaceTabs: class {} }));
function fixture(index: number) {
    const group = new WorkspaceTabs();
    const notes = Array.from({ length: 4 }, () => ({ parent: group } as WorkspaceLeaf));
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
    const dest = {
        view: { containerEl: { ownerDocument: new EventTarget() } },
        openFile: jest.fn(async () => {
            w.activeLeaf = null;
            changed(null);
        }),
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
    expect(dest.openFile).toHaveBeenCalledWith(file, {
        active: false,
        eState: { subpath: "#page=201" },
    });
    expect(w.activeLeaf).toBeNull();
    expect(cancel.signal.aborted).toBe(true);
    expect(w.offref).toHaveBeenCalledTimes(1);
    expect(w.offref).toHaveBeenCalledWith("subscription");
});
