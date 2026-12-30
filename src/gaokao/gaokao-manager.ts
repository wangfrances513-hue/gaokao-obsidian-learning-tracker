/* eslint-disable camelcase -- Persisted GAOKAO/event field names are snake_case by contract. */

import {
    GaokaoEntityInspection,
    GaokaoEntityRegistry,
    GaokaoEntitySource,
} from "src/gaokao/entity-registry";
import { GaokaoFeedback } from "src/gaokao/feedback";
import {
    createLearningEvent,
    getLearningEventHistory,
    isRoundEvidence,
    LearningEvent,
    LearningEventFactory,
    LearningEventInput,
    LearningEventValidationIssue,
    ReviewRating,
    RoundScheduleReceipt,
} from "src/gaokao/learning-event";
import {
    clockIssue, completionIssue, deriveRoundState, evidenceIssue, hasCycleRef, isPendingRoundCommit,
    PendingRoundCommit, recoveryPosition, ReviewRound, ROUND_EVENT_TYPE, RoundCompletionInput,
    sameRoundData, schedulerResponseFor,
} from "src/gaokao/review-flow";
import { ReviewResponse } from "src/scheduling/algorithms/base/repetition-item";

export interface GaokaoPluginData {
    version: 1 | 2;
    learningEvents: LearningEvent[];
    pendingRoundCommit?: PendingRoundCommit;
    [key: string]: unknown;
}

export function createDefaultGaokaoPluginData(): GaokaoPluginData {
    return { version: 2, learningEvents: [] };
}

export interface GaokaoDataTransaction {
    readonly data: GaokaoPluginData;
    save: (next: GaokaoPluginData, target?: { path: string; verify: () => void | Promise<void> }) => Promise<void>;
}

/** Preserve the values displayed at confirmation across both asynchronous write queues. */
export function copyRoundInput(input: RoundCompletionInput): RoundCompletionInput {
    return { ...input, ...(input.evidence && { evidence: { ...input.evidence } }),
        ...(input.expectedSchedule && { expectedSchedule: { ...input.expectedSchedule } }) };
}

export interface RoundTarget {
    /** Transaction-local comparison only. Never include this in a saved receipt. */
    body?: string;
    entityId: string;
    path: string;
    subject?: string;
    schedule: RoundScheduleReceipt | null;
}

export interface RoundCommitIO {
    readTarget: (entityId: string) => Promise<RoundTarget>;
    checkAction: (target: RoundTarget, input: RoundCompletionInput) => Promise<void>;
    prepareSchedule: (target: RoundTarget, response: ReviewResponse) => RoundScheduleReceipt;
    readSelected?: (entityId: string, path: string, subject: string) => Promise<RoundTarget>;
    writeSchedule: (pending: PendingRoundCommit, subject?: string, body?: string) => Promise<void>;
    refresh: (event: LearningEvent, subject?: string) => Promise<void>;
}

export type RoundCommitResult =
    | { status: "committed"; event: LearningEvent; refreshIssue?: string }
    | { status: "blocked" | "pending"; issue: string };

type RecoveryAction = "continue" | "record";
export type RoundRecoveryChoice = RecoveryAction | {
    action: RecoveryAction;
    reviewed: PendingRoundCommit;
    originalSubject: string;
};

// Bind each reviewed receipt to its own in-memory note snapshot. Neither
// the recovery dialog nor v2 storage receives a copy of the Markdown.
const reviewedBodies = new WeakMap<PendingRoundCommit, string>();

/** A recovery decision covers one particular JSON receipt, even while queued. */
export function copyRecoveryChoice(choice: RoundRecoveryChoice): RoundRecoveryChoice {
    if (typeof choice === "string") return choice;
    const copy = JSON.parse(JSON.stringify(choice)) as typeof choice;
    const body = reviewedBodies.get(choice.reviewed);
    if (body !== undefined) reviewedBodies.set(copy.reviewed, body);
    return copy;
}

export interface RoundRecoveryInspection {
    position: "none" | "before" | "after" | "ambiguous" | "changed" | "committed";
    issue: string;
    pending?: PendingRoundCommit;
    subject?: string;
    verify?: { action: RecoveryAction; round: ReviewRound };
}

export type RecordLearningEventResult =
    | { status: "recorded"; event: LearningEvent }
    | { status: "ordinary"; inspection: GaokaoEntityInspection }
    | { status: "invalid_entity"; inspection: GaokaoEntityInspection }
    | { status: "invalid_event"; issues: LearningEventValidationIssue[] }
    | { status: "persistence_error"; error: unknown };

/** Snapshot only the identity fields shared by scheduled and manual history writes. */
export function reviewIdentity(path: string, { status, entity }: GaokaoEntityInspection) {
    return { path, status, id: entity?.gaokao_id, subject: entity?.subject, type: entity?.entity_type, state: entity?.status };
}

export interface GaokaoManagerDependencies {
    getData: () => GaokaoPluginData;
    transact: <T>(operation: (transaction: GaokaoDataTransaction) => Promise<T>) => Promise<T>;
    eventFactory?: LearningEventFactory;
}

export class GaokaoManager {
    private readonly registry = new GaokaoEntityRegistry();
    private readonly dependencies: GaokaoManagerDependencies;
    private eventWriteQueue: Promise<void> = Promise.resolve();
    // Subject is absent from the v2 receipt. Never infer it from a path, ID or fresh metadata.
    private confirmedPending?: { pending: PendingRoundCommit; subject: string; body?: string };
    // A JSON copy loses object identity. It can stand for a previous inspection
    // only while all inspections of this pending event agree on one body.
    private inspected?: { eventId: string; body: string | null };

    constructor(dependencies: GaokaoManagerDependencies) {
        this.dependencies = dependencies;
    }

    rebuildIndex(sources: GaokaoEntitySource[]): void {
        this.registry.rebuild(sources);
    }

    updateEntitySource(path: string, frontmatter: unknown): void {
        this.registry.upsert(path, frontmatter);
    }

    removeEntitySource(path: string): void {
        this.registry.remove(path);
    }

    renameEntitySource(oldPath: string, newPath: string): void {
        this.registry.rename(oldPath, newPath);
    }

    inspect(path: string): GaokaoEntityInspection {
        return this.registry.inspect(path);
    }

    getHistory(entityId: string): LearningEvent[] {
        return getLearningEventHistory(this.dependencies.getData().learningEvents, entityId);
    }

    getCandidatePaths(entityId: string): string[] {
        return this.registry.getCandidatePaths(entityId);
    }

    getKnowledgePoints() {
        return this.registry.getKnowledgePoints();
    }

    getEntities() {
        return this.registry.getEntities();
    }

    getInspections(): GaokaoEntityInspection[] {
        return this.registry.getAllInspections();
    }

    resolveEntity(entityId: string) {
        return this.registry.getEntityById(entityId);
    }

    async recordForPath(
        path: string,
        input: Omit<LearningEventInput, "entity_id" | "source_path">,
        verifyTarget?: () => Promise<void>,
    ): Promise<RecordLearningEventResult> {
        const inspection = this.registry.inspect(path);
        if (inspection.status === "ordinary") return { status: "ordinary", inspection };
        if (inspection.status !== "valid" || !inspection.entity) {
            return { status: "invalid_entity", inspection };
        }

        // Ordinary history writes share the queue and ID space with pending rounds.
        const selected = reviewIdentity(path, inspection);
        const confirmed = { ...input };
        try {
            return await this.enqueueEventWrite<RecordLearningEventResult>(async () => this.dependencies.transact<RecordLearningEventResult>(async (transaction) => {
                const currentInspection = this.registry.inspect(path);
                if (currentInspection.status === "ordinary") {
                    return { status: "ordinary", inspection: currentInspection };
                }
                if (currentInspection.status !== "valid" || !currentInspection.entity) {
                    return { status: "invalid_entity", inspection: currentInspection };
                }

                if (!sameRoundData(selected, reviewIdentity(path, currentInspection)) ||
                    !sameRoundData(confirmed, input)) {
                    return { status: "invalid_event", issues: [{ code: "stale_action", message: "目标或记录有变，请重新核对。" }] };
                }
                const data = transaction.data;
                if (hasCycleRef(input as LearningEvent) || input.schedule_after !== undefined || input.evidence !== undefined) {
                    return { status: "invalid_event", issues: [{ code: "flow_context", message: "流程上下文只能通过完成本轮入口提交。" }] };
                }
                const existingIds = new Set(data.learningEvents.map((event) => event.event_id));
                if (data.pendingRoundCommit) existingIds.add(data.pendingRoundCommit.event.event_id);
                const created = createLearningEvent(
                    {
                        ...confirmed,
                        entity_id: selected.id,
                        source_path: path,
                    },
                    existingIds,
                    this.dependencies.eventFactory,
                );
                if (created.ok === false) return { status: "invalid_event", issues: created.issues };

                try {
                    await transaction.save({ ...data, learningEvents: [...data.learningEvents, created.event] }, {
                        path,
                        verify: async () => {
                            if (verifyTarget) await verifyTarget();
                            if (!sameRoundData(selected, reviewIdentity(path, this.registry.inspect(path)))) {
                                throw new Error("保存期间记录目标已改变。");
                            }
                        },
                    });
                } catch (error: unknown) {
                    return { status: "persistence_error", error };
                }
                return { status: "recorded", event: created.event };
            }));
        } catch (error: unknown) { return { status: "persistence_error", error }; }
    }

    getRoundState(entityId: string) {
        const data = this.dependencies.getData();
        return deriveRoundState(data.learningEvents, entityId, data.version);
    }

    async commitRound(input: RoundCompletionInput, io: RoundCommitIO): Promise<RoundCommitResult> {
        const confirmed = copyRoundInput(input);
        let result: RoundCommitResult;
        try {
            result = await this.dependencies.transact(async (transaction): Promise<RoundCommitResult> => {
                const data = transaction.data;
                if (data.pendingRoundCommit) return { status: "pending", issue: "有未确认提交，请先核对同一笔 pending。" };
                if (!sameRoundData(confirmed, input)) return { status: "blocked", issue: "排队期间确认内容已改变，请重新核对。" };
                const derived = deriveRoundState(data.learningEvents, confirmed.entityId, data.version);
                if (derived.ok === false) return { status: "blocked", issue: derived.issue };
                const timestamp = (this.dependencies.eventFactory?.now() ?? new Date()).toISOString();
                const issue = completionIssue(confirmed, derived.state,
                    data.learningEvents.filter((event) => event.entity_id === confirmed.entityId), timestamp);
                if (issue) return { status: "blocked", issue };
                const target = await io.readTarget(confirmed.entityId);
                if (target.entityId !== confirmed.entityId || target.subject !== confirmed.expectedSubject ||
                    (confirmed.expectedPath !== undefined && target.path !== confirmed.expectedPath) ||
                    (confirmed.expectedSchedule !== undefined && !sameRoundData(target.schedule, confirmed.expectedSchedule))) {
                    return { status: "blocked", issue: "提交目标、路径、学科或排期已改变，请重新确认。" };
                }
                if (derived.state.tail && !sameRoundData(target.schedule, derived.state.tail.schedule_after)) {
                    return { status: "blocked", issue: "当前持久排期与链尾收据不符，未覆盖或重新评分。" };
                }
                const checked = { ...target, schedule: target.schedule && { ...target.schedule } };
                await io.checkAction(target, input);
                const after = io.prepareSchedule(target, schedulerResponseFor(confirmed.userRating));
                if (!sameRoundData(input, confirmed) || !sameRoundData(target, checked)) {
                    return { status: "blocked", issue: "确认期间提交内容已改变，请重新核对。" };
                }
                const created = createLearningEvent({
                    entity_id: confirmed.entityId,
                    event_type: ROUND_EVENT_TYPE[derived.state.round],
                    source_path: checked.path,
                    cycle_ref: confirmed.expectedCycleRef,
                    schedule_after: after,
                    ...(confirmed.userRating === undefined ? {} : { rating: confirmed.userRating }),
                    ...(confirmed.evidence === undefined ? {} : { evidence: confirmed.evidence }),
                    ...(confirmed.durationMinutes === undefined ? {} : { duration_minutes: confirmed.durationMinutes }),
                }, new Set(data.learningEvents.map((event) => event.event_id)), {
                    createId: this.dependencies.eventFactory?.createId ?? (() => crypto.randomUUID()),
                    now: () => new Date(timestamp),
                });
                if (created.ok === false) return { status: "blocked", issue: created.issues.map((item) => item.message).join(" ") };
                // Replay the exact v2 event we would persist, including the first commit from v1.
                // Keep the final replay too: nothing here certifies a future disk write.
                const replay = deriveRoundState([...data.learningEvents, created.event], confirmed.entityId, 2);
                if (replay.ok === false) return { status: "blocked", issue: replay.issue };
                if (replay.state.cycleRef !== created.event.event_id) {
                    return { status: "blocked", issue: "候选事件与流程链尾不符，未写入。" };
                }
                // Validation can await the host. Check the originally selected note again before any write.
                const latest = io.readSelected ? await io.readSelected(checked.entityId, checked.path, checked.subject)
                    : await io.readTarget(checked.entityId);
                if (!sameRoundData(latest, checked) || !sameRoundData(input, confirmed)) {
                    return { status: "blocked", issue: "确认期间目标或排期已改变，未写入。" };
                }
                const pending: PendingRoundCommit = { event: created.event, schedule_before: checked.schedule };
                try {
                    await transaction.save({ ...data, version: 2, pendingRoundCommit: pending }, {
                        path: pending.event.source_path,
                        verify: () => this.checkSelected(io, pending, checked.subject, pending.schedule_before, checked.body),
                    });
                } catch (error: unknown) {
                    return { status: "pending", issue: `准备保存未确认，未开始排期写入：${errorMessage(error)}` };
                }
                this.confirmedPending = checked.subject === undefined ? undefined : { pending, subject: checked.subject, body: checked.body };
                try {
                    await this.writePendingSchedule(pending, checked.subject, io);
                } catch (error: unknown) {
                    // A throw does not establish that the note write did not happen.
                    const observed = await this.inspectPending(transaction.data, io);
                    return { status: "pending", issue: `${observed.issue} ${errorMessage(error)}` };
                }
                const observed = await io.readTarget(checked.entityId);
                if (!sameRoundData(observed, { ...checked, schedule: pending.event.schedule_after })) {
                    return { status: "pending", issue: "排期回读未确认目标状态；保留 pending，未追加事件。" };
                }
                // A successful write plus readback establishes this live boundary even if before=after.
                return await this.finishPending(transaction, pending, io, checked.subject);
            });
        } catch (error: unknown) {
            result = { status: this.dependencies.getData().pendingRoundCommit ? "pending" : "blocked", issue: errorMessage(error) };
        }
        return await this.refreshCommitted(result, io, confirmed.expectedSubject);
    }

    async inspectRoundRecovery(io: RoundCommitIO): Promise<RoundRecoveryInspection> {
        try {
            return await this.dependencies.transact(async (transaction) => {
                const result = await this.inspectPending(transaction.data, io);
                if (result.verify && result.pending) {
                    const body = reviewedBodies.get(result.pending);
                    const eventId = result.pending.event.event_id;
                    if (body !== undefined) {
                        const conflict = this.inspected?.eventId === eventId && this.inspected.body !== body;
                        this.inspected = { eventId, body: conflict ? null : body };
                    }
                }
                return result;
            });
        } catch (error: unknown) {
            return { position: "changed", issue: errorMessage(error) };
        }
    }

    /** Called only by an explicit recovery choice, never by load or redraw. */
    async recoverRound(eventId: string, choice: RoundRecoveryChoice, io: RoundCommitIO): Promise<RoundCommitResult> {
        const decision = copyRecoveryChoice(choice);
        let subject: string | undefined;
        let result: RoundCommitResult;
        try {
            result = await this.dependencies.transact(async (transaction): Promise<RoundCommitResult> => {
                const observed = await this.inspectPending(transaction.data, io);
                const pending = observed.pending;
                if (!pending || pending.event.event_id !== eventId) return { status: "blocked", issue: "恢复目标已改变。" };
                if (!sameRoundData(decision, choice)) return { status: "pending", issue: "恢复确认内容有变，请重新核对。" };
                subject = observed.subject;
                let action: RecoveryAction;
                if (observed.verify) {
                    const body = reviewedBodies.get(pending);
                    const snapshot = typeof choice === "string" ? undefined : reviewedBodies.get(choice.reviewed);
                    const reviewed = snapshot ?? (this.inspected?.eventId === eventId ? this.inspected.body : undefined);
                    if (typeof choice === "string" || choice.action !== observed.verify.action ||
                        (reviewed !== undefined && reviewed !== body) ||
                        choice.originalSubject !== observed.subject || !sameRoundData(choice.reviewed, pending)) {
                        return { status: "pending", issue: "原活动、学科或恢复目标未核实，保留待核记录。" };
                    }
                    action = choice.action;
                    // Older receipts carry no text. Bind this explicit recovery
                    // to its own checked note, without reconstructing the old one.
                    this.confirmedPending = { pending, subject: choice.originalSubject, body };
                } else {
                    const allowed = observed.position === "before" ? "continue"
                        : observed.position === "after" || observed.position === "committed" ? "record" : null;
                    if (!allowed || choice !== allowed) return { status: "pending", issue: observed.issue };
                    action = choice;
                }
                if (action === "continue") {
                    try { await this.writePendingSchedule(pending, observed.subject, io); }
                    catch (error: unknown) { return { status: "pending", issue: errorMessage(error) }; }
                }
                return await this.finishPending(transaction, pending, io, observed.subject);
            });
        } catch (error: unknown) {
            result = { status: "pending", issue: errorMessage(error) };
        }
        return await this.refreshCommitted(result, io, subject);
    }

    // The store awaits its own disk comparison. Recheck the selected note
    // after that read and before either persistence step, including recovery.
    private async checkSelected(io: RoundCommitIO, pending: PendingRoundCommit, subject: string | undefined,
        schedule: RoundScheduleReceipt | null, body: string | undefined): Promise<void> {
        const { entity_id: entityId, source_path: path } = pending.event;
        const target = io.readSelected ? await io.readSelected(entityId, path, subject) : await io.readTarget(entityId);
        if (target.entityId !== entityId || target.path !== path || target.subject !== subject ||
            target.body !== body || !sameRoundData(target.schedule, schedule)) throw new Error("保存前身份、题面或排期已变化。");
    }

    private async writePendingSchedule(pending: PendingRoundCommit, subject: string | undefined, io: RoundCommitIO): Promise<void> {
        const target = await io.readTarget(pending.event.entity_id);
        if (target.entityId !== pending.event.entity_id || target.path !== pending.event.source_path ||
            target.subject !== subject || target.body !== this.confirmedPending?.body ||
            !sameRoundData(target.schedule, pending.schedule_before)) {
            throw new Error("排期写入前目标、学科或原排期已改变。");
        }
        await io.writeSchedule(pending, subject, target.body);
    }

    private async inspectPending(data: GaokaoPluginData, io: RoundCommitIO): Promise<RoundRecoveryInspection> {
        const pending = data.pendingRoundCommit;
        if (!pending) return { position: "none", issue: "没有待恢复提交。" };
        if (data.version !== 2 || !isPendingRoundCommit(pending)) return { position: "changed", issue: "pending 结构或版本无法识别。" };
        if (pending.event.evidence !== undefined && !isRoundEvidence(pending.event.evidence)) {
            return { position: "changed", issue: "待恢复的活动证据无法核实，保留原 pending，请人工核对。", pending };
        }
        const existing = data.learningEvents.find((event) => event.event_id === pending.event.event_id);
        if (existing && !sameRoundData(existing, pending.event)) return { position: "changed", issue: "固定事件 ID 的内容不符。", pending };
        const history = data.learningEvents.filter((event) => event.event_id !== pending.event.event_id);
        const prior = deriveRoundState(history, pending.event.entity_id, data.version);
        const replay = deriveRoundState([...history, pending.event], pending.event.entity_id, data.version);
        if (prior.ok === false || replay.ok === false || prior.state.cycleRef !== pending.event.cycle_ref ||
            (prior.state.tail && !sameRoundData(prior.state.tail.schedule_after, pending.schedule_before))) {
            return { position: "changed", issue: "pending 的前驱、事件链或收据不符。", pending };
        }
        // Recovery can still create a new event. Historical replay alone cannot authorize it.
        if (!existing) {
            const { timestamp, entity_id: entity, evidence } = pending.event;
            const { round, tail } = prior.state;
            const issue = clockIssue(timestamp, tail) || ((round === "R4" || round === "R5") &&
                evidenceIssue(evidence, round, tail, timestamp, history.filter(event => event.entity_id === entity)));
            if (issue) return { position: "changed", issue, pending };
        }
        const actual = await io.readTarget(pending.event.entity_id);
        const known = this.confirmedPending;
        if (actual.entityId !== pending.event.entity_id || actual.path !== pending.event.source_path ||
            (known && (!sameRoundData(known.pending, pending) || actual.subject !== known.subject || actual.body !== known.body))) {
            return { position: "changed", issue: "目标身份、学科或待核记录有变化，停止恢复。", pending };
        }
        const state = recoveryPosition(pending, actual.schedule);
        const position = existing ? (state === "after" || state === "ambiguous" ? "committed" : "changed") : state;
        if (!known && actual.subject !== undefined && position !== "ambiguous" && position !== "changed") {
            // A store may reuse its receipt object across simultaneous inspections.
            const reviewed = { ...pending };
            if (actual.body !== undefined) reviewedBodies.set(reviewed, actual.body);
            return { position: "changed", issue: "原记录未保存学科，恢复前请重新核对原活动和目标。", pending: reviewed,
                subject: actual.subject, verify: { round: prior.state.round,
                    action: position === "before" ? "continue" : "record" } };
        }
        const messages = {
            committed: "固定事件已存在，仅可核对并清除对应 pending。",
            before: "排期仍为 before，本轮未完成；可明确继续同一候选。",
            after: "排期已更新，记录待核对；可仅完成固定 ID 的记录。",
            ambiguous: "before 与 after 相同，无法自动确定中断位置；保留 pending 并停止。",
            changed: "持久排期与 before/after 均不符；保留 pending 并停止。",
        };
        return { position, issue: messages[position], pending, subject: actual.subject };
    }

    private async finishPending(transaction: GaokaoDataTransaction, pending: PendingRoundCommit, io: RoundCommitIO,
        subject?: string): Promise<RoundCommitResult> {
        const actual = await io.readTarget(pending.event.entity_id);
        if (actual.entityId !== pending.event.entity_id || actual.path !== pending.event.source_path ||
            actual.subject !== subject || actual.body !== this.confirmedPending?.body ||
            !sameRoundData(actual.schedule, pending.event.schedule_after)) {
            return { status: "pending", issue: "事件提交前排期或身份发生变化。" };
        }
        const data = transaction.data;
        if (!sameRoundData(data.pendingRoundCommit, pending)) return { status: "pending", issue: "待核提交已变化，停止追加。" };
        const existing = data.learningEvents.find((event) => event.event_id === pending.event.event_id);
        if (existing && !sameRoundData(existing, pending.event)) return { status: "pending", issue: "固定事件 ID 内容冲突。" };
        const next = { ...data, learningEvents: existing ? [...data.learningEvents] : [...data.learningEvents, pending.event] };
        const replay = deriveRoundState(next.learningEvents, pending.event.entity_id, next.version);
        if (replay.ok === false) return { status: "pending", issue: replay.issue };
        delete next.pendingRoundCommit;
        try {
            await transaction.save(next, {
                path: pending.event.source_path,
                verify: () => this.checkSelected(io, pending, subject, pending.event.schedule_after, this.confirmedPending?.body),
            });
        }
        catch (error: unknown) { return { status: "pending", issue: `排期已更新，记录保存未确认：${errorMessage(error)}` }; }
        this.confirmedPending = undefined;
        this.inspected = undefined;
        return { status: "committed", event: pending.event };
    }

    private async refreshCommitted(result: RoundCommitResult, io: RoundCommitIO, subject?: string): Promise<RoundCommitResult> {
        if (result.status !== "committed") return result;
        try { await io.refresh(result.event, subject); }
        catch (error: unknown) { return { ...result, refreshIssue: `本轮已提交，派生界面刷新失败：${errorMessage(error)}` }; }
        return result;
    }

    async recordReviewForPath(
        path: string,
        response: ReviewResponse,
        feedback: GaokaoFeedback = {},
        verifyTarget?: () => Promise<void>,
    ): Promise<RecordLearningEventResult | null> {
        const rating = reviewResponseToRating(response);
        if (rating === null) return null;
        return await this.recordForPath(path, { event_type: "review", rating, ...feedback }, verifyTarget);
    }

    private async enqueueEventWrite<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.eventWriteQueue.then(operation, operation);
        this.eventWriteQueue = result.then(
            (): undefined => undefined,
            (): undefined => undefined,
        );
        return await result;
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "提交状态无法确认。";
}

export function reviewResponseToRating(response: ReviewResponse): ReviewRating | null {
    switch (response) {
        case ReviewResponse.Again:
            return "again";
        case ReviewResponse.Hard:
            return "hard";
        case ReviewResponse.Good:
            return "good";
        case ReviewResponse.Easy:
            return "easy";
        case ReviewResponse.Reset:
            return null;
    }
}
