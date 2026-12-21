import moment from "moment";
import { Notice, TFile, WorkspaceLeaf } from "obsidian";

import { readRoundScheduleFrontmatter } from "src/data/data-structures/file/note-file";
import { SettingsUtil } from "src/data/settings";
import type { RoundScheduleReceipt } from "src/gaokao/learning-event";
import { createTodayEventReader, sameRoundData } from "src/gaokao/review-flow";
import { inspectR1Text, type PracticeHost } from "src/gaokao/review-presentation";
import {
    buildTodayPlan,
    TodayPlan,
    TodayPlanItem,
    TodayPlannerCandidate,
    TodayScheduleState,
} from "src/gaokao/today-planner";
import type SRPlugin from "src/main";
import {
    GAOKAO_TODAY_VIEW_TYPE,
    GaokaoTodayView,
} from "src/ui/obsidian-ui-components/item-views/gaokao-today-view";
import { globalDateProvider } from "src/utils/dates";

export interface GaokaoTodaySnapshot {
    plan: TodayPlan;
    invalidOrDuplicateCount: number;
    pendingIssue?: string;
    syncIssue?: string;
}

export class GaokaoTodayManager {
    private view: GaokaoTodayView | null = null;

    constructor(private readonly plugin: SRPlugin,
        private readonly study?: (item: TodayPlanItem, host: PracticeHost) => Promise<void>) {
        this.plugin.registerView(GAOKAO_TODAY_VIEW_TYPE, (leaf: WorkspaceLeaf) => {
            this.view = new GaokaoTodayView(leaf, this);
            return this.view;
        });
    }

    private opening?: Promise<void>;

    openToday(): Promise<void> {
        if (this.opening === undefined) {
            this.opening = this.openLeaf().finally(() => { this.opening = undefined; });
        }
        return this.opening;
    }

    private async openLeaf(): Promise<void> {
        const leaves = this.plugin.app.workspace.getLeavesOfType(GAOKAO_TODAY_VIEW_TYPE);
        const leaf = leaves[0] ?? this.plugin.app.workspace.getLeaf(true);
        const previous = leaf.view;
        await leaf.setViewState({ type: GAOKAO_TODAY_VIEW_TYPE, active: true });
        await this.plugin.app.workspace.revealLeaf(leaf);
        // A newly created or deferred view has already scheduled its first read in onOpen.
        if (previous instanceof GaokaoTodayView && leaf.view === previous) previous.redraw();
    }

    async createSnapshot(): Promise<GaokaoTodaySnapshot> {
        const syncIssue = this.plugin.dataManager.todaySyncIssue;
        if (syncIssue) {
            return {
                plan: buildTodayPlan([], { todayUnix: globalDateProvider.today.valueOf() }),
                invalidOrDuplicateCount: 0,
                syncIssue,
            };
        }
        const { app, dataManager: manager } = this.plugin;
        const { vault, metadataCache } = app;
        const { gaokao, settings } = manager.data;
        const { learningEvents, version, pendingRoundCommit } = gaokao;
        const length = learningEvents.length;
        const todayUnix = globalDateProvider.today.valueOf();
        const locked = manager.syncLock;
        const loaded = manager.isOsrCoreLoaded();
        let changed = false;
        const invalidate = () => { changed = true; };
        const ids = new Set<string>();
        const candidates: (TodayPlannerCandidate & { receipt?: RoundScheduleReceipt | null })[] = [];
        const refs = [];
        let metadataRef;
        const stale = () => {
            throw Object.assign(new Error("Today 读取期间状态改变，请重新核对。"), { reason: "stale" });
        };
        try {
            if (vault.on) {
                refs.push(vault.on("modify", invalidate));
                refs.push(vault.on("create", invalidate));
                refs.push(vault.on("delete", invalidate));
                refs.push(vault.on("rename", invalidate));
            }
            if (metadataCache) metadataRef = metadataCache.on("changed", invalidate);

            // Consume in registry order. A5 supplies a one-item lookahead iterator.
            for (const { path, entity } of manager.getGaokaoEntities()) {
                const id = entity.gaokao_id;
                if (changed || ids.has(id) || manager.syncLock !== locked ||
                    manager.data.gaokao !== gaokao || gaokao.pendingRoundCommit !== pendingRoundCommit) stale();
                ids.add(id);
                const file = vault.getAbstractFileByPath(path);
                let schedule: TodayScheduleState = { kind: "unavailable" };
                let receipt: RoundScheduleReceipt | null | undefined;
                let r1Action: string | undefined;
                if (file instanceof TFile && loaded && !locked) {
                    try {
                        const metadata = await manager.createSRNoteTFile(file).readPersistentMetadata();
                        r1Action = inspectR1Text(metadata.text).hasMaterial ? "R1 待完成：确认入库并记录" : "R1 待入库：先确认来源材料";
                        if (metadata.frontmatter.gaokao_id !== id ||
                            !SettingsUtil.isAnyTagANoteReviewTag(settings, metadata.tags) ||
                            SettingsUtil.isAnyTagIgnoredForNotes(settings, metadata.tags) ||
                            SettingsUtil.isPathInFoldersToIgnore(settings, path)) throw new Error("身份或复习标签待核对。");
                        const value = readRoundScheduleFrontmatter(metadata.frontmatter);
                        schedule = value === null ? { kind: "none" } : { kind: "scheduled", dueUnix: moment(value.due, "YYYY-MM-DD", true).valueOf() };
                        receipt = value;
                    } catch { schedule = { kind: "invalid" }; }
                }
                candidates.push({ path, title: file instanceof TFile ? file.basename : path,
                    entity, events: [], schedule, receipt, r1Action });
            }
        } finally {
            for (const ref of refs) vault.offref(ref);
            if (metadataRef) metadataCache.offref(metadataRef);
        }

        // The transaction owner replaces gaokao on a save. Never mix generations,
        // or interpret a failed metadata read as a verified null receipt.
        if (changed || this.plugin.app !== app || app.vault !== vault || this.plugin.dataManager !== manager ||
            manager.data.gaokao !== gaokao || manager.data.settings !== settings ||
            gaokao.version !== version || gaokao.learningEvents !== learningEvents || learningEvents.length !== length ||
            gaokao.pendingRoundCommit !== pendingRoundCommit || manager.todaySyncIssue ||
            manager.syncLock !== locked || manager.isOsrCoreLoaded() !== loaded ||
            globalDateProvider.today.valueOf() !== todayUnix) stale();

        const read = createTodayEventReader(learningEvents, version);
        for (const row of candidates) {
            const { events, flow } = read(row.entity.gaokao_id);
            row.events = events;
            row.flow = flow;
            if (row.receipt !== undefined && flow.ok && flow.state.tail) {
                try {
                    if (!sameRoundData(row.receipt, flow.state.tail.schedule_after)) {
                        row.flowIssue = "当前排期与流程收据不符，待核对";
                    }
                } catch { row.schedule = { kind: "invalid" }; }
            }
        }

        const inspections = manager.getGaokaoInspections();
        // On a cold host core readiness may precede the last metadata callbacks.
        // Never infer an empty queue from an incompletely populated registry.
        if (metadataCache?.getFileCache && vault.getMarkdownFiles) {
            const known = new Set<string>();
            let valid = 0;
            for (const entry of inspections) {
                known.add(entry.path);
                if (entry.status !== "valid") continue;
                if (!entry.entity || !ids.has(entry.entity.gaokao_id)) stale();
                valid++;
            }
            if (valid !== ids.size) stale();
            for (const file of vault.getMarkdownFiles()) {
                const cache = metadataCache.getFileCache(file);
                if (!cache || (cache.frontmatter?.gaokao_id && !known.has(file.path))) stale();
            }
        }
        const invalidOrDuplicateCount = inspections
            .filter(
                (inspection) =>
                    inspection.status === "invalid" || inspection.status === "duplicate",
            ).length;

        const plan = buildTodayPlan(candidates, { todayUnix });
        if (globalDateProvider.today.valueOf() !== todayUnix) stale();
        return {
            plan,
            invalidOrDuplicateCount,
            ...(this.plugin.dataManager.data.gaokao.pendingRoundCommit ? {
                pendingIssue: `存在未确认提交：${this.plugin.dataManager.data.gaokao.pendingRoundCommit.event.entity_id}。排期可能已改变；先核对同一提交，后续流程暂停。`,
            } : {}),
        };
    }

    redraw(): void {
        this.view?.redraw();
    }

    detach(): void {
        this.plugin.app.workspace
            .getLeavesOfType(GAOKAO_TODAY_VIEW_TYPE)
            .forEach((leaf) => leaf.detach());
        this.view = null;
    }

    readiness(): string | undefined {
        const data = this.plugin.dataManager;
        return data.todaySyncIssue ?? (!data.isOsrCoreLoaded() ? "正在同步，请稍候。" : undefined);
    }

    async openEntity(item: TodayPlanItem, host?: PracticeHost): Promise<void> {
        const { entityId } = item;
        const data = this.plugin.dataManager;
        if (data.todaySyncIssue || data.syncLock || !data.isOsrCoreLoaded()) {
            if (host) throw new Error("同步未完成。");
            new Notice("Today 同步未完成，请刷新后再试。", 10000);
            return;
        }
        if (data.data.gaokao.pendingRoundCommit) {
            if (host) throw new Error("请先核对上次提交。");
            return this.openRecovery();
        }
        const resolved = data.resolveGaokaoEntity(entityId);
        if (!resolved) {
            if (host) throw new Error("身份待核对。");
            new Notice("GAOKAO：实体当前无唯一有效路径，未执行导航。", 10000);
            return;
        }
        const current = data.gaokaoManager.getRoundState(entityId);
        if (item.flowIssue || !current.ok || current.state.round !== item.round ||
            current.state.cycleRef !== item.cycleRef || resolved.path !== item.path ||
            resolved.entity.subject !== item.subject) {
            if (host) throw new Error("轮次待核对。");
            new Notice("项目或轮次已变化，请刷新后重新选择。", 10000);
            return;
        }
        const file = this.plugin.app.vault.getAbstractFileByPath(resolved.path);
        if (!(file instanceof TFile)) {
            if (host) throw new Error("实体不可读。");
            new Notice("GAOKAO：实体文件当前不可用，未执行导航。", 10000);
            return;
        }
        if (host && (item.round === "R2" || item.round === "R3")) {
            if (!this.study) throw new Error("独立作答视图尚未就绪。");
            return this.study(item, host);
        }
        await this.plugin.dataManager.openRoundEntry(entityId);
    }

    async openRecovery(): Promise<void> {
        const pending = this.plugin.dataManager.data.gaokao.pendingRoundCommit;
        if (pending) await this.plugin.dataManager.openRoundEntry(pending.event.entity_id);
    }
}
