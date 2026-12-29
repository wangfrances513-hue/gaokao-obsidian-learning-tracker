import { App, Notice, TFile, Workspace, WorkspaceLeaf, WorkspaceTabs } from "obsidian";

// Desktop closes to the next tab. Insert only our new source before its owner.
// WorkspaceTabs satisfies WorkspaceSplit structurally in the public API.
export function sourceLeaf(w: Workspace, origin: WorkspaceLeaf): WorkspaceLeaf | undefined {
    if (w.activeLeaf !== origin) return;
    const group = origin.parent;
    if (
        typeof WorkspaceTabs === "function" &&
        group instanceof WorkspaceTabs &&
        typeof w.createLeafInParent === "function"
    ) {
        const siblings: WorkspaceLeaf[] = [];
        w.iterateAllLeaves((leaf) => {
            if (leaf.parent === group) siblings.push(leaf);
        });
        const index = siblings.indexOf(origin);
        if (index >= 0) return w.createLeafInParent(group, index);
    }
    return w.getLeaf("tab");
}

// Scope all observations to one native leaf. Any interaction cancels the correction.
export async function openPage(
    app: App,
    dest: WorkspaceLeaf,
    file: TFile,
    mark: string,
    alive: () => boolean,
    cancel: AbortController,
) {
    const w = app.workspace,
        wanted = Number(mark.substring(5)),
        doc = dest.view.containerEl.ownerDocument;
    const stop = () => cancel.abort(),
        path = file.path;
    let verified = false,
        corrected = false,
        wrong = 0,
        stable = 0;
    for (const event of ["wheel", "pointerdown", "touchstart", "keydown"])
        doc.addEventListener(event, stop, {
            capture: true,
            passive: true,
            signal: cancel.signal,
        });
    const changed = w.on("active-leaf-change", (leaf) => {
        if (leaf !== dest) stop();
    });
    const release = () => w.offref(changed);
    cancel.signal.addEventListener("abort", release, { once: true });
    const stillHere = () =>
        alive() &&
        w.activeLeaf === dest &&
        w.getActiveFile() === file &&
        file.path === path &&
        dest.view.getViewType() === "pdf" &&
        dest.view.containerEl.isConnected;
    try {
        // The new leaf is already selected. Activating again on asynchronous
        // completion would override a subsequent user selection.
        await dest.openFile(file, { active: false, eState: { subpath: "#" + mark } });
        const start = performance.now();
        while (performance.now() - start < 4900 && !cancel.signal.aborted && stillHere()) {
            await new Promise((r) => window.setTimeout(r, 55));
            if (cancel.signal.aborted || !stillHere()) break;
            const panel = dest.view.containerEl;
            const actual = Number(panel.querySelector<HTMLInputElement>(".pdf-page-input")?.value);
            // A short page can share the viewport with several complete neighbours.
            // The page field follows the native viewer's current page, not the centre.
            const native = (
                dest.view as unknown as {
                    viewer?: {
                        child?: {
                            pdfViewer?: {
                                pdfViewer?: {
                                    container: HTMLElement;
                                    currentPageNumber: number;
                                    pagesCount: number;
                                };
                            };
                        };
                    };
                }
            ).viewer?.child?.pdfViewer?.pdfViewer;
            const bound =
                native && native.container === panel.querySelector(".pdf-viewer-container");
            const canvas = panel.querySelector<HTMLCanvasElement>(
                '.page[data-page-number="' + wanted + '"] canvas',
            );
            const rect = canvas?.getBoundingClientRect(),
                box = panel.getBoundingClientRect();
            const visible =
                canvas?.width > 0 &&
                rect.right > box.left &&
                rect.left < box.right &&
                Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top + 64) >
                    Math.min(90, rect.height * 0.45);
            if (actual === wanted && visible && (!bound || native.currentPageNumber === wanted)) {
                wrong = 0;
                if (++stable >= 6 && performance.now() - start > 820) {
                    verified = true;
                    break;
                }
            } else {
                stable = 0;
                if (
                    actual > 0 &&
                    actual !== wanted &&
                    ++wrong >= 3 &&
                    performance.now() - start > 445 &&
                    !corrected
                ) {
                    // A repeated subpath may be coalesced while the initial layout is settling.
                    // Move the actual sheet once, then verify the page field and canvas afresh.
                    const sheet = panel.querySelector<HTMLElement>(
                        '.page[data-page-number="' + wanted + '"]',
                    );
                    if (sheet && sheet.clientHeight > 0) {
                        corrected = true;
                        if (
                            bound &&
                            native.container.contains(sheet) &&
                            native.currentPageNumber === actual &&
                            Number.isSafeInteger(wanted) &&
                            wanted > 0 &&
                            wanted <= native.pagesCount
                        ) {
                            // Select the page through PDF.js. Never assign the toolbar value.
                            // Keep the post-navigation field and canvas checks even on failure.
                            try {
                                native.currentPageNumber = wanted;
                            } catch {
                                break;
                            }
                            continue;
                        }
                        sheet.scrollIntoView({
                            block: sheet.clientHeight < box.height - 64 ? "center" : "start",
                            inline: "nearest",
                            behavior: "instant",
                        });
                    }
                }
            }
        }
    } finally {
        stop();
        if (!verified && stillHere())
            new Notice("原件位置未确认，请核对文件、电子第 " + wanted + " 页及题号。");
    }
}
