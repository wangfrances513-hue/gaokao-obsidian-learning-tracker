import { App, finishRenderMath, renderMath, TFile, WorkspaceLeaf } from "obsidian";

import type { RoundCommitResult } from "src/gaokao/gaokao-manager";
import { calculateGaokaoImageSha256, detectGaokaoImageKind } from "src/gaokao/image-evidence";
import { diagram, discloses } from "src/gaokao/practice-material";
import type { PracticeHost } from "src/gaokao/review-presentation";

export async function questionImages(app: App, text: string): Promise<Blob[]> {
    const blobs: Blob[] = [];
    for (const [, path, digest, extension] of text.matchAll(diagram)) {
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || file.path !== path || path.split("/").includes(".."))
            throw new Error("题图位置不可核对。");
        const bytes = await app.vault.readBinary(file);
        if ((await calculateGaokaoImageSha256(bytes)) !== digest) throw new Error("题图已改变。");
        // A browser can decode a different format despite the declared MIME type.
        if (detectGaokaoImageKind(new Uint8Array(bytes)) !== (extension === "png" ? "png" : "jpeg"))
            throw new Error("题图格式不符。");
        const blob = new Blob([bytes], { type: extension === "png" ? "image/png" : "image/jpeg" });
        const bitmap = await createImageBitmap(blob);
        bitmap.close();
        blobs.push(blob);
    }
    return blobs;
}

function typeset(parent: HTMLElement, text: string): void {
    for (const part of text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+\$)/)) {
        if (part.length > 2 && part.startsWith("$") && part.endsWith("$")) {
            const block = part.startsWith("$$");
            const n = block ? 2 : 1;
            const math = renderMath(part.slice(n, -n), block);
            const unsafe = "a, image, img, mjx-merror, [href], [data-href], [title]";
            if (math.matches(unsafe) || math.querySelector(unsafe))
                throw new Error("公式需要核对。");
            parent.append(math);
        } else parent.append(part);
    }
}

// Native top-layer modality makes all other panes inert, including the AX tree.
// The only content inserted here is the approved projection, never the note.
export function paperSurface(
    app: App,
    leaf: WorkspaceLeaf,
    round: "R2" | "R3",
    current: () => boolean,
    leave: () => void,
): PracticeHost {
    const doc = leaf.view.containerEl.ownerDocument;
    const shell = doc.createElement("dialog");
    if (!shell.showModal || app.workspace.activeLeaf !== leaf || doc.querySelector("dialog[open]"))
        throw new Error("独立作答窗口不可用。");
    let otherWindow = false;
    app.workspace.iterateAllLeaves((l) => {
        if (l.view.containerEl.ownerDocument !== doc) otherWindow = true;
    });
    if (otherWindow) throw new Error("另一个窗口可能含有讲解，未开始本轮。");
    const day = new Date().toDateString();
    let valid = true;
    let release: (() => void) | undefined;
    const urls: string[] = [];
    const subscriptions: (() => void)[] = [];
    if (doc.querySelector("dialog.gaokao-paper")) throw new Error("已有独立作答。");
    const title = doc.title;
    shell.className = "gaokao-paper";
    shell.setAttribute("aria-label", "独立作答");
    const panel = shell.createDiv("gaokao-today-page");
    const exit = panel.createEl("button", { text: "退出独立作答" });
    const article = panel.createEl("article", { cls: "gt-paper" });
    article.setAttribute("aria-live", "polite");
    article.textContent = "正在核对本轮材料…";
    const active = () =>
        valid &&
        current() &&
        shell.open &&
        shell.isConnected &&
        app.workspace.activeLeaf === leaf &&
        day === new Date().toDateString();
    function invalidate() {
        if (!valid) return;
        valid = false;
        release?.();
        urls.forEach((url) => URL.revokeObjectURL(url));
        article.replaceChildren("本轮已暂停，请退出后重新核对材料和排期。");
        for (const el of Array.from(shell.querySelectorAll(".modal-container button")))
            el.setAttribute("disabled", "");
    }
    function close() {
        if (!shell.isConnected) return;
        shell.querySelector<HTMLElement>(".modal-close-button")?.click();
        invalidate();
        subscriptions.forEach((off) => off());
        shell.close();
        shell.remove();
        if (doc.title === "独立作答" && app.workspace.activeLeaf === leaf) doc.title = title;
        leave();
    }
    doc.body.append(shell);
    try {
        shell.showModal();
    } catch (e) {
        shell.remove();
        throw e;
    }
    doc.title = "独立作答";
    const shieldTitle = new MutationObserver(() => {
        if (shell.open && doc.title !== "独立作答") doc.title = "独立作答";
    });
    shieldTitle.observe(doc.head, { childList: true, subtree: true, characterData: true });
    subscriptions.push(() => shieldTitle.disconnect());
    shell.oncancel = (e) => {
        e.preventDefault();
        close();
    };
    shell.onclose = close;
    exit.onclick = close;
    // Block application shortcuts while the paper owns keyboard focus.
    shell.onkeydown = (e) => {
        e.stopPropagation();
        if ((e.metaKey || e.ctrlKey) && !["c", "a", "+", "-", "="].includes(e.key))
            e.preventDefault();
    };
    const workspace = app.workspace;
    const refs = [
        workspace.on("active-leaf-change", (l) => {
            if (l !== leaf) invalidate();
        }),
        workspace.on("window-open", invalidate),
    ];
    const files = [
        app.vault.on("modify", invalidate),
        app.vault.on("rename", invalidate),
        app.vault.on("delete", invalidate),
        app.vault.on("create", invalidate),
    ];
    const meta = app.metadataCache.on("changed", invalidate);
    const deadline = new Date();
    deadline.setHours(24, 0, 0, 0);
    const midnight = window.setTimeout(invalidate, deadline.getTime() - Date.now());
    const timer = window.setTimeout(invalidate, 15000);
    subscriptions.push(() => {
        window.clearTimeout(midnight);
        window.clearTimeout(timer);
        refs.forEach((ref) => workspace.offref(ref));
        files.forEach((ref) => app.vault.offref(ref));
        app.metadataCache.offref(meta);
    });
    return {
        leaf,
        current: active,
        onLeave: (f) => {
            release = f;
        },
        close,
        invalidate,
        show(text, attempt, images = []) {
            if (!active()) throw new Error("本轮已失效。");
            window.clearTimeout(timer);
            const body = doc.createElement("div");
            body.className = "gt-material";
            let offset = 0;
            for (const match of text.matchAll(diagram)) {
                typeset(body, text.slice(offset, match.index));
                const img = doc.createElement("img");
                const url = URL.createObjectURL(images[urls.length]);
                urls.push(url);
                img.alt = "题图 " + urls.length;
                img.onerror = invalidate;
                img.src = url;
                body.append(img);
                offset = match.index + match[0].length;
            }
            typeset(body, text.slice(offset));
            // The renderer may have created additional visible or accessible text.
            // Check it while detached, before exposing either the task or the action.
            const reveals = (value: string) => discloses(value, round === "R3");
            const labels = ["aria-label", "aria-description", "alt", "title"];
            if (
                reveals(body.textContent ?? "") ||
                Array.from(body.children).some((node) => reveals(node.textContent ?? "")) ||
                Array.from(
                    body.querySelectorAll(labels.map((name) => "[" + name + "]").join(",")),
                ).some((node) => labels.some((name) => reveals(node.getAttribute(name) ?? "")))
            ) {
                throw new Error("请先核对必要题图或本轮材料。");
            }
            article.replaceChildren();
            const heading = article.createEl("h1", {
                text: round === "R2" ? "纸笔作答" : "关键词回忆",
            });
            heading.tabIndex = -1;
            article.append(body);
            if (text.includes("$")) void Promise.resolve(finishRenderMath()).catch(invalidate);
            const footer = article.createDiv("gt-footer");
            footer.createEl("span", { text: "保留纸笔原答，交回后集中核对。" });
            const action = footer.createEl("button", { text: "作答后记录表现" });
            action.onclick = () => {
                if (!active() || action.disabled || !action.isConnected) return;
                action.disabled = true;
                void attempt().finally(() => {
                    if (active()) action.disabled = false;
                });
            };
            heading.focus();
            return action;
        },
    };
}

// The note-change notification retires the active session before the write
// receipt arrives. Only update that original shell, never a new attempt.
export function reportPaperResult(
    shell: Element | null | undefined,
    result: RoundCommitResult,
): void {
    if (!shell?.isConnected || result.status === "blocked") return;
    const article = shell.querySelector(".gt-paper");
    if (!article) return;
    article.replaceChildren(
        result.status === "committed"
            ? "本轮已记录。请退出独立作答，查看下一轮安排。"
            : "本轮提交尚未确认。请退出后核对原提交，勿重复记录。",
    );
}
