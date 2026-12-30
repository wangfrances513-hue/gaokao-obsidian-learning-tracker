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

// A canvas can overlap the leaf while falling outside the PDF scrollport.
// Keep the existing toolbar clearance and intersect every clipping ancestor.
function visiblePage(canvas: HTMLCanvasElement, viewport: HTMLElement, box: DOMRect) {
    if (!canvas?.width || !canvas.height) return false;
    const win = canvas.ownerDocument.defaultView;
    if (!win) return false;
    const rect = canvas.getBoundingClientRect();
    let left = Math.max(0, box.left, rect.left),
        right = Math.min(win.innerWidth, box.right, rect.right),
        top = Math.max(0, box.top + 64, rect.top),
        bottom = Math.min(win.innerHeight, box.bottom, rect.bottom);
    for (let el: HTMLElement = canvas; el; el = el.parentElement) {
        const style = win.getComputedStyle(el);
        if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            style.contentVisibility === "hidden" ||
            style.opacity === "0"
        )
            return false;
        const clipX =
            el === viewport ||
            /^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowX || style.overflow);
        const clipY =
            el === viewport ||
            /^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowY || style.overflow);
        if (!clipX && !clipY) continue;
        const clip = el.getBoundingClientRect();
        if (clipX) {
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
        }
        if (clipY) {
            top = Math.max(top, clip.top);
            bottom = Math.min(bottom, clip.bottom);
        }
    }
    return (
        right - left > Math.min(90, rect.width * 0.45) &&
        bottom - top > Math.min(90, rect.height * 0.45)
    );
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
            // Viewer classes can change independently of the PDF.js binding.
            // Only a container in this leaf can provide the native fallback.
            const viewport =
                panel.querySelector<HTMLElement>(".pdf-viewer-container") ??
                (native?.container && panel.contains(native.container) ? native.container : null);
            const bound = viewport && native?.container === viewport;
            // A loading handle or a contradictory native page count cannot
            // confirm a page. Keep the DOM fallback for hosts without a handle.
            if (
                !Number.isSafeInteger(wanted) ||
                wanted < 1 ||
                (native && !native.container) ||
                (bound && !(wanted <= native.pagesCount))
            ) {
                stable = wrong = 0;
                continue;
            }
            const sheet = (viewport ?? panel).querySelector<HTMLElement>(
                '.page[data-page-number="' + wanted + '"]',
            );
            const box = panel.getBoundingClientRect();
            const visible = visiblePage(sheet?.querySelector("canvas"), viewport, box);
            if (
                actual === wanted &&
                visible &&
                (!native || (bound && native.currentPageNumber === wanted))
            ) {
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
                    if (sheet && sheet.clientHeight > 0) {
                        corrected = true;
                        if (
                            bound &&
                            native.container.contains(sheet) &&
                            native.currentPageNumber === actual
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
