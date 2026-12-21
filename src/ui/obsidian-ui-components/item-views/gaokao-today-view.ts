/* eslint-disable camelcase -- Existing GAOKAO entity types use persisted snake_case values. */

import "src/ui/obsidian-ui-components/item-views/gaokao-today-view.css";
import { ItemView, setIcon, WorkspaceLeaf } from "obsidian";

import { paperSurface } from "src/gaokao/practice-surface";
import type { GaokaoTodayManager } from "src/gaokao/today-manager";
import { TodayPlanItem } from "src/gaokao/today-planner";
import { formatDate } from "src/utils/dates";

export const GAOKAO_TODAY_VIEW_TYPE = "gaokao-today-view";

const ENTITY_TYPE_LABELS = {
    knowledge_point: "知识点",
    problem_case: "题例",
    resource_unit: "资源",
} as const;

const NEED_LABELS = {
    again: "需重做",
    hard: "较难",
    unrated: "未评分",
    good: "顺利",
    easy: "轻松",
} as const;

export class GaokaoTodayView extends ItemView {
    private renderGeneration = 0;
    constructor(
        leaf: WorkspaceLeaf,
        private readonly todayManager: GaokaoTodayManager,
    ) {
        super(leaf);
        this.navigation = false;
    }

    getViewType(): string {
        return GAOKAO_TODAY_VIEW_TYPE;
    }

    getDisplayText(): string {
        return "GAOKAO Today";
    }

    getIcon(): string {
        return "calendar-check-2";
    }

    protected onOpen(): Promise<void> {
        if (this.app?.vault?.on && this.registerEvent) {
            const changed = () => this.invalidate();
            this.registerEvent(this.app.vault.on("modify", changed));
            this.registerEvent(this.app.vault.on("create", changed));
            this.registerEvent(this.app.vault.on("rename", changed));
            this.registerEvent(this.app.vault.on("delete", changed));
            this.registerEvent(this.app.metadataCache.on("changed", changed));
        }
        this.redraw();
        return Promise.resolve();
    }

    private expiry?: number;
    private loading = false;

    private invalidate(): void {
        if (!this.contentEl.isConnected) return;
        this.reset();
        this.header();
        this.status("资料或日期已变化，请刷新后重新核对。", true);
    }

    private release?: () => void;
    private closePaper?: () => void;

    private reset(): number {
        window.clearTimeout(this.expiry);
        this.loading = false;
        this.entering = false;
        this.release?.();
        this.release = undefined;
        this.contentEl.empty();
        this.contentEl.addClass("gaokao-today-page");
        this.contentEl.scrollTop = 0;
        return ++this.renderGeneration;
    }

    protected onClose(): Promise<void> {
        this.reset();
        this.closePaper?.();
        return Promise.resolve();
    }

    redraw(): void {
        const generation = this.reset();
        this.loading = true;
        this.status("正在核对今日排期…");
        this.expiry = window.setTimeout(() => {
            if (generation !== this.renderGeneration) return;
            this.reset();
            this.header();
            this.status("核对超时，未取得完整排期。请刷新。", true);
        }, 7000);
        void this.renderSnapshot(generation).catch((error: unknown) => {
            if (generation !== this.renderGeneration) return;
            this.reset();
            this.header();
            const sync = this.todayManager.readiness?.();
            const stale = (error as { reason?: string } | null)?.reason === "stale";
            this.status(sync ?? (stale ? "资料或日期已变化，请刷新后重新核对。" :
                "暂时无法读取排期。请检查连接后刷新。"), true);
        });
    }

    private status(message: string, warning = false): HTMLElement {
        const panel = this.contentEl.createDiv(warning ? "gt-message gt-warning" : "gt-message");
        panel.setAttr("role", warning ? "alert" : "status");
        panel.createEl("p", { text: message });
        return panel;
    }

    private control(
        parent: HTMLElement,
        text: string,
        callback: () => void,
        icon?: string,
    ): HTMLButtonElement {
        const button = parent.createEl("button", { cls: "gt-control" });
        button.setAttr("type", "button");
        if (icon) setIcon(button.createSpan(), icon);
        button.createSpan({ text });
        button.onClickEvent(callback);
        return button;
    }

    private header(date?: number): void {
        const bar = this.contentEl.createDiv("gt-header");
        const title = bar.createDiv("gt-heading");
        if (date !== undefined) {
            const meta = title.createDiv("gt-date");
            setIcon(meta.createSpan(), "calendar-days");
            meta.createSpan({ text: formatDate(date) });
        }
        title.createEl("h1", { text: "今日复习" });
        this.control(bar, "刷新", () => this.redraw(), "refresh-cw");
    }

    private async renderSnapshot(generation: number): Promise<void> {
        const snapshot = await this.todayManager.createSnapshot();
        if (generation !== this.renderGeneration) return;
        window.clearTimeout(this.expiry);
        this.loading = false;
        const midnight = new Date();
        midnight.setHours(24, 0, 0, 0);
        this.expiry = window.setTimeout(() => this.invalidate(), midnight.getTime() - Date.now());
        const { plan, invalidOrDuplicateCount: invalid } = snapshot;
        this.contentEl.empty();
        this.header(plan.todayUnix);
        const issue = snapshot.syncIssue ?? this.todayManager.readiness?.();
        if (issue) {
            this.status(issue, true);
            return;
        }
        if (snapshot.pendingIssue) {
            const pending = this.status("上次提交还没有收到确认。请先核对，避免重复记录。", true);
            this.control(pending, "核对未确认提交", () => {
                if (generation === this.renderGeneration) void this.todayManager.openRecovery();
            });
            return;
        }

        const partial = invalid > 0 || plan.unavailableScheduleCount > 0;
        if (partial) {
            const issues: string[] = [];
            if (invalid) issues.push(`${invalid} 项无效或重复`);
            if (plan.unavailableScheduleCount)
                issues.push(`${plan.unavailableScheduleCount} 项调度状态不可用`);
            this.status(issues.join("，") + "。以下仅列出已核实的项目。", true);
        }
        const due = plan.protectedReviews;
        const minimum = new Set(plan.minimumRecommendedReviews.map((item) => item.entityId));
        if (!due.length) {
            this.status(partial ? "到期情况尚未核全。" : "今天没有到期复习。");
        } else {
            const summary = this.contentEl.createDiv("gt-summary");
            summary.createSpan({ text: (partial ? "已核实到期" : "到期") + ` ${due.length} 项` });
            const ready = due.filter(
                (item) => minimum.has(item.entityId) && !item.flowIssue,
            ).length;
            if (ready && !partial) summary.createSpan({ text: `建议先做 ${ready} 项` });
            const first = !partial && due[0].round && !due[0].flowIssue ? due[0] : null;
            if (first) this.row(this.contentEl, first, 1, true, false, true);
            if (!first || due.length > 1) {
                const list = this.contentEl.createEl("section", { cls: "gt-section" });
                list.createEl("h2", { text: first ? "其余到期项目" : "到期项目" });
                due.forEach((item, index) => {
                    if (item !== first)
                        this.row(
                            list,
                            item,
                            index + 1,
                            false,
                            !partial && minimum.has(item.entityId),
                            true,
                        );
                });
            }
        }
        if (!partial && plan.discretionaryWork.length) {
            const extra = this.contentEl.createEl("details", { cls: "gt-section gt-extra" });
            extra.createEl("summary", {
                text: `自主学习 · ${plan.discretionaryWork.length} 项未排期`,
            });
            plan.discretionaryWork.forEach((item, i) =>
                this.row(extra, item, i + 1, false, false, false),
            );
        }
    }

    private row(
        parent: HTMLElement,
        item: TodayPlanItem,
        index: number,
        primary: boolean,
        priority: boolean,
        due: boolean,
    ): void {
        const button = parent.createEl("button", { cls: primary ? "gt-row gt-lead" : "gt-row" });
        button.setAttr("type", "button");
        const blocked = !!item.flowIssue || !item.round;
        const protectedText = item.round === "R2" || item.round === "R3";
        const action = item.round === "R2" ? "纸笔作答" : "关键词回忆";
        const title = blocked ? "待核对" : protectedText ? action : item.title;
        const round = item.round ?? "待核对";
        const position = String(index).padStart(2, "0");
        const status = due
            ? item.dueStatus === "overdue"
                ? `逾期 ${item.overdueDays} 天`
                : "今日到期"
            : "自主学习";
        const label = [
            item.subject,
            round,
            `第 ${index} 项`,
            title,
            status,
            priority && !blocked ? "建议先做" : "",
        ];
        button.setAttr("aria-label", label.filter(Boolean).join("，"));
        button.disabled = blocked;
        const generation = this.renderGeneration;
        button.onClickEvent(() => {
            if (!blocked && button.isConnected && this.renderGeneration === generation)
                void this.enter(item, button);
        });
        if (!primary) button.createSpan({ cls: "gt-number", text: position });
        const main = button.createSpan("gt-main");
        if (primary) {
            const pre = main.createSpan("gt-pre");
            setIcon(pre.createSpan(), protectedText ? "book-open" : "bookmark");
            pre.createSpan({
                text: `第 ${position} 项  ·  ${round}  ·  ${ENTITY_TYPE_LABELS[item.entityType]}`,
            });
        }
        const heading = main.createSpan("gt-title");
        heading.createSpan({ text: item.subject + " · " + title });
        if (!primary && priority && !blocked)
            heading.createSpan({ cls: "gt-priority", text: "先做" });
        const parts = primary ? [status] : [round, ENTITY_TYPE_LABELS[item.entityType], status];
        if (item.needLabel !== "unrated") parts.push("上次" + NEED_LABELS[item.needLabel]);
        if (!blocked && !protectedText) parts.push(item.action);
        main.createSpan({ cls: "gt-meta", text: parts.join("  ·  ") });
        if (!blocked) {
            const end = button.createSpan("gt-cta");
            if (primary)
                end.createSpan({
                    text:
                        item.round === "R2"
                            ? "查看题面"
                            : item.round === "R3"
                              ? "查看关键词"
                              : "打开本轮",
                });
            setIcon(end.createSpan(), primary ? "arrow-right" : "chevron-right");
        }
    }

    private entering = false;

    private async enter(
        item: TodayPlanItem,
        button: HTMLButtonElement,
    ): Promise<void> {
        if (this.loading || this.entering) return;
        const generation = this.renderGeneration;
        const current = () => this.renderGeneration === generation;
        this.entering = true;
        this.contentEl.querySelectorAll<HTMLButtonElement>(".gt-row").forEach(row => { row.disabled = true; });
        button.setAttr("aria-busy", "true");
        const note = button.createSpan({ cls: "gt-progress", text: "正在核对…" });
        note.setAttr("role", "status");
        try {
            if (item.round !== "R2" && item.round !== "R3") {
                await this.todayManager.openEntity(item);
                return;
            }
            const paper = paperSurface(this.app, this.leaf, item.round, current, () => {
                this.closePaper = undefined;
                if (current()) this.redraw();
            });
            this.closePaper = paper.close;
            this.release = paper.invalidate;
            await this.todayManager.openEntity(item, paper);
            if (current()) this.contentEl.empty();
        } catch {
            if (!current()) return;
            this.reset();
            this.header();
            this.status("项目、轮次或材料还需核对。若题目需要原图，请让 GPT 核对本题净图。", true);
            this.control(this.contentEl, "返回列表", () => this.redraw(), "arrow-left");
        } finally {
            if (current()) {
                this.entering = false;
                if (button.isConnected) this.redraw();
            }
            note.remove();
            button.removeAttribute("aria-busy");
        }
    }

}
