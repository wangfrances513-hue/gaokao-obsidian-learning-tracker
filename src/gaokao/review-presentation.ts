import { App, loadMathJax, MarkdownView, TFile, WorkspaceLeaf } from "obsidian";

import { requiresPlayback } from "src/gaokao/listening";
import { compact, diagram, discloses, unsafePractice } from "src/gaokao/practice-material";
import { questionImages } from "src/gaokao/practice-surface";
import { ReviewRound } from "src/gaokao/review-flow";

export const ROUND_SECTIONS = [
    "Source",
    "Prompt",
    "Cues",
    "Core Idea",
    "Error Boundaries",
    "Solution Skeleton",
    "Original Evidence",
    "Detailed Solution",
    "Deep Dive",
    "Variant Pool",
] as const;

export interface RoundSection {
    name: string;
    line: number;
    content: string;
}
export interface RoundPresentationPlan {
    rootLine: number;
    sections: RoundSection[];
    openLines: number[];
}
export type PresentationPlanResult =
    | { ok: true; plan: RoundPresentationPlan }
    | { ok: false; issue: string };

export function inspectR1Text(text: string) {
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)\r?\n/, "");
    const section = (name: string) =>
        new RegExp(`^## (?:${name})\\s*\\r?\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m")
            .exec(body)?.[1]
            ?.trim() ?? "";
    const source = section("Source|来源");
    const prompt = section("Prompt|题面");
    const images = [...body.matchAll(/!\[\[([^\]\n]+)\]\]/g)].map((match) => match[1]);
    return {
        body,
        source,
        prompt,
        images,
        hasMaterial: !!(source || prompt || images.length),
        variantPool: section("Variant Pool"),
    };
}

/** Parse only; an unsafe body is never rendered as a fallback. */
export function planRoundPresentation(
    text: string,
    title: string,
    round: "R2" | "R3",
    textOnly = false,
): PresentationPlanResult {
    const fail = (issue: string): PresentationPlanResult => ({ ok: false, issue });
    const lines = text.split(/\r?\n/);
    let start = 0;
    if (lines[0] === "---") {
        const end = lines.findIndex(
            (line, index) => index > 0 && (line === "---" || line === "..."),
        );
        if (end < 0) return fail("YAML 边界不完整。");
        start = end + 1;
    }
    let rootLine = -1;
    const sections: RoundSection[] = [];
    let current: RoundSection | undefined;
    for (let line = start; line < lines.length; line++) {
        const value = lines[line];
        if (/^# /.test(value)) {
            if (rootLine !== -1 || sections.length || value.slice(2).trim() !== title)
                return fail("一级标题与当前 Identity 不符或重复。");
            rootLine = line;
            continue;
        }
        if (/^## /.test(value)) {
            const rawName = value.slice(3).trim();
            const name = rawName === "Original Image" ? "Original Evidence" : rawName;
            if (!ROUND_SECTIONS.some((known) => known === name))
                return fail(`存在未知区块：${rawName}。请人工准备后再复习。`);
            if (sections.some((section) => section.name === name))
                return fail(`区块 ${name} 重复或存在证据别名冲突。`);
            current = { name, line, content: "" };
            sections.push(current);
            continue;
        }
        if (/^\s{0,3}#{1,6}\s/.test(value)) return fail("存在未识别的标题层级，请人工核对。");
        if (!current && value.trim()) return fail("标题外存在正文或图片，无法安全折叠。");
        if (current) current.content += `${value}\n`;
    }
    if (rootLine < 0) return fail("缺少明确的 Identity 一级标题。");
    const source = sections.find((section) => section.name === "Source");
    if (!source?.content.trim()) return fail("Source 缺失，请先补充现实材料位置。");
    if (/!\[|<|>/.test(source.content)) return fail("Source 含嵌入或不明确标记，不能默认展开。");
    const shown = sections.find((section) => section.name === (round === "R2" ? "Prompt" : "Cues"));
    if (!shown?.content.trim()) return fail(`${round === "R2" ? "无答案 Prompt" : "Cues"} 缺失。`);
    // Neither the paper surface nor the folded note can play a reviewed excerpt.
    // Check only the task selected for this round, never a hidden section.
    if (round === "R2" && requiresPlayback(shown.content))
        return fail("题目依赖听力材料，请先核对对应音轨和区间。");
    if (textOnly) {
        // Only the dedicated plain-text reader can omit a single terminal coaching note.
        const rows = shown.content.trim().split(/\r?\n/);
        // A standalone transcription credit is not a reference to a required
        // diagram. Remove only this provenance line, then validate the full task.
        if (
            round === "R2" &&
            /^\*\*课程原题（图[一二三四五六七八九十\d]+，按截图转写）\*\*$/.test(rows[0])
        ) {
            rows.shift();
        }
        if (
            round === "R2" &&
            rows.length &&
            /^[-+]?重点任务[：:]/.test(compact(rows[rows.length - 1]))
        ) {
            // Removing a mislabeled constraint could change what the learner must solve.
            const tail = compact(rows[rows.length - 1])
                .split(":")
                .slice(1)
                .join(":");
            if (
                !/^(?:(?:请|注意|提醒|记得|务必)?(?:认真|仔细|独立|自行|再次)?(?:审题|检查|验算|核对|作答|阅读题目)|提醒|(?:不要|勿|请勿)(?:提前)?(?:泄露|泄题|提示|看答案)|(?:private|hidden|internal|synthetic|teacher|coaching)(?:focus|note|reminder)?)[。.!]?$/i.test(
                    tail,
                )
            )
                return fail("请核对题目范围。");
            rows.pop();
        }
        shown.content = rows.join("\n").trim();
        if (unsafePractice(shown.content, round)) {
            return fail("本轮需核对题图或题面，暂不展示。");
        }
    }
    // Folding can hide an entire section, never just one line of a prompt.
    // A protected display must not rely on the reader ignoring the last line.
    if (discloses(shown.content, round === "R3") || discloses(title)) {
        return fail("当前材料含解答或教学标记，未打开原文。请先核对本轮净材料。");
    }
    const hasLink = /\[\[|\]\(|https?:|obsidian:/i;
    if (round === "R3") {
        if (hasLink.test(shown.content)) return fail("Cues 含链接，未打开原文。");
        const cues = shown.content
            .trim()
            .split(/\r?\n/)
            .filter((line) => line.trim());
        if (
            cues.length < 3 ||
            cues.length > 5 ||
            cues.some(
                (line) =>
                    !/^\s*[-*]\s+\S/.test(line) ||
                    !compact(line.trim().slice(1)) ||
                    line.length > 80,
            )
        ) {
            return fail("Cues 需要 3–5 行短关键词列表；请人工补充，不自动生成答案。");
        }
        if (!textOnly && /!\[|<|>/.test(shown.content)) return fail("Cues 含不明确嵌入。");
    }
    if (round === "R2" && /<\/?(?:iframe|script|img|video|audio|details)|```/.test(shown.content))
        return fail("Prompt 含不能确认安全的动态或代码区块。");
    const openLines = textOnly
        ? [shown.line]
        : hasLink.test(source.content) || discloses(source.content)
          ? [rootLine, shown.line]
          : [rootLine, source.line, shown.line];
    return { ok: true, plan: { rootLine, sections, openLines } };
}

export function practiceText(text: string, title: string, round: "R2" | "R3"): string | null {
    const result = planRoundPresentation(text, title, round, true);
    if (!result.ok) return null;
    return (
        result.plan.sections.find((part) => part.name === (round === "R2" ? "Prompt" : "Cues"))
            ?.content || null
    );
}

export interface PracticeHost {
    leaf: WorkspaceLeaf;
    current: () => boolean;
    onLeave: (release: () => void) => void;
    close?: () => void;
    invalidate?: () => void;
    show: (text: string, onAttempt: () => Promise<void>, images?: Blob[]) => HTMLElement;
}

interface PresentationSession {
    entityId: string;
    cycleRef: string;
    round: ReviewRound;
    file: TFile;
    path: string;
    text: string;
    action: HTMLElement;
    practice?: PracticeHost;
}

/** Native folding candidate. First-frame/image/leaf behavior still requires G4 observation. */
export class RoundPresentation {
    private readonly sessions = new Map<WorkspaceLeaf, PresentationSession>();

    constructor(private readonly app: App) {}

    async openPractice(
        host: PracticeHost,
        file: TFile,
        text: string,
        entityId: string,
        cycleRef: string,
        round: "R2" | "R3",
        onAttempt: () => Promise<void>,
    ): Promise<void> {
        const pathAtOpen = file.path;
        const material = practiceText(text, file.basename, round);
        if (!material) throw new Error("请先核对必要题图或本轮材料。未打开含解答的原页。");
        // Only the selected Prompt may supply verified images. Do not borrow another subject's diagram.
        const subject = /^subject:[ \t]*["']?([^"'\s]+)["']?[ \t]*$/m.exec(
            text.split(/^# /m, 1)[0],
        )?.[1];
        for (const [, path] of material.matchAll(diagram)) {
            const parts = path.split("/");
            if (
                !subject ||
                subject !== parts[2] ||
                parts.some(
                    (part) =>
                        part === "." ||
                        part === ".." ||
                        /[|#%?<>[\]\p{Cc}\p{Cf}]/u.test(part.normalize("NFKC")) ||
                        discloses(part),
                )
            )
                throw new Error("请先核对必要题图或本轮材料。");
        }
        const images = await questionImages(this.app, material);
        if (material.includes("$")) await loadMathJax();
        // Decoding and math loading can outlive both the initiating read and a
        // rename. A TFile is mutable, so object identity alone is insufficient.
        if (
            (await this.app.vault.read(file)) !== text ||
            file.path !== pathAtOpen ||
            !host.current() ||
            this.app.workspace.activeLeaf !== host.leaf
        )
            throw new Error("当前页面已变化。");
        this.sessions.get(host.leaf)?.action.remove();
        const action = host.show(material, onAttempt, images);
        this.sessions.set(host.leaf, {
            entityId,
            cycleRef,
            round,
            file,
            path: pathAtOpen,
            text,
            action,
            practice: host,
        });
        host.onLeave(() => {
            if (this.sessions.get(host.leaf)?.practice === host) this.sessions.delete(host.leaf);
        });
    }

    async open(
        file: TFile,
        entityId: string,
        cycleRef: string,
        round: "R2" | "R3",
        onComplete: () => Promise<void>,
    ): Promise<void> {
        const text = await this.app.vault.read(file);
        const parsed = planRoundPresentation(text, file.basename, round);
        if (parsed.ok === false) throw new Error(parsed.issue);
        const leaf = this.app.workspace.getLeaf();
        const previous = this.sessions.get(leaf);
        if (
            previous?.entityId === entityId &&
            previous.cycleRef === cycleRef &&
            previous.round === round &&
            previous.text === text &&
            previous.path === file.path &&
            leaf.view instanceof MarkdownView &&
            leaf.view.file === file
        )
            return;
        // Conceal the leaf's existing view host before openFile can render a different MarkdownView.
        const host = leaf.view.containerEl.parentElement;
        if (!host) throw new Error("无法隔离当前 leaf 的显示容器，未打开正文。");
        const visibility = host.style.visibility;
        host.setCssProps({ visibility: "hidden" });
        let ready = false;
        try {
            previous?.action.remove();
            this.sessions.delete(leaf);
            await leaf.openFile(file, { active: true, state: { mode: "source", source: false } });
            const view = leaf.view;
            if (
                !(view instanceof MarkdownView) ||
                view.file !== file ||
                view.getMode() !== "source" ||
                view.containerEl.parentElement !== host ||
                this.app.workspace.activeLeaf !== leaf ||
                view.editor.getValue() !== text
            ) {
                throw new Error("Markdown 编辑视图、active leaf 或正文状态不符，停止展示。");
            }
            view.editor.exec("foldAll");
            for (const line of parsed.plan.openLines) {
                view.editor.setCursor({ line, ch: 0 });
                view.editor.exec("toggleFold");
            }
            view.editor.setCursor({ line: parsed.plan.rootLine, ch: 0 });
            const action = view.containerEl.createDiv("gaokao-round-action");
            action.createSpan({
                text: `${round} · ${entityId}｜实际尝试后记录；展开正文不自动完成。`,
            });
            const button = action.createEl("button", { text: "完成本轮" });
            button.addEventListener("click", () => {
                void onComplete();
            });
            this.sessions.set(leaf, {
                entityId,
                cycleRef,
                round,
                file,
                path: file.path,
                text,
                action,
            });
            ready = true;
        } finally {
            if (!ready) await leaf.setViewState({ type: "empty" });
            host.setCssProps({ visibility });
        }
    }

    async assertReady(
        entityId: string,
        cycleRef: string | null,
        round: ReviewRound,
    ): Promise<void> {
        const leaf = this.app.workspace.activeLeaf;
        const session = leaf && this.sessions.get(leaf);
        if (session?.practice)
            await questionImages(
                this.app,
                practiceText(session.text, session.file.basename, round === "R2" ? "R2" : "R3") ??
                    "",
            );
        if (
            !session ||
            session.entityId !== entityId ||
            session.cycleRef !== cycleRef ||
            session.round !== round ||
            (await this.app.vault.read(session.file)) !== session.text ||
            session.file.path !== session.path ||
            this.app.workspace.activeLeaf !== leaf ||
            this.sessions.get(leaf) !== session ||
            (session.practice
                ? !session.practice.current() || !session.action.isConnected
                : !(leaf.view instanceof MarkdownView) ||
                  leaf.view.file !== session.file ||
                  leaf.view.getMode() !== "source" ||
                  leaf.view.editor.getValue() !== session.text)
        ) {
            throw new Error("本轮展示会话已失效或窗格/内容改变，请重新准备展示。");
        }
    }

    clear(entityId: string): void {
        for (const [leaf, session] of this.sessions) {
            if (session.entityId === entityId) {
                session.practice?.close?.();
                session.action.remove();
                this.sessions.delete(leaf);
            }
        }
    }

    dispose(): void {
        for (const session of this.sessions.values()) {
            session.practice?.close?.();
            session.action.remove();
        }
        this.sessions.clear();
    }
}
