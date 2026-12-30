import { Notice, TFile } from "obsidian";

import { OsrCore } from "src/data/core";
import { DataStore, StorageType } from "src/data/data-store/base/data-store";
import { DataStoreAlgorithm } from "src/data/data-store/base/data-store-algorithm";
import { NoteDataFileModifier } from "src/data/data-store/notes-data-store/note-data-file-modifier";
import { NoteDataStoreAlgorithmOsr } from "src/data/data-store/notes-data-store/note-data-store-algorithm-osr";
import { NotesDataStore } from "src/data/data-store/notes-data-store/notes-data-store";
import { QuestionPostponementList } from "src/data/data-structures/card/questions/question-postponement-list";
import { TopicPath } from "src/data/data-structures/deck/topic-path";
import { ISRNoteTFile, readRoundScheduleFrontmatter, receiptFromSchedule, scheduleFromReceipt, SRNoteTFile, StaleReviewError } from "src/data/data-structures/file/note-file";
import { PluginData } from "src/data/plugin-data";
import { PluginDataManager } from "src/data/plugin-data-manager";
import { SettingsUtil, SRSettings } from "src/data/settings";
import { SettingsManager } from "src/data/settings-manager";
import { GaokaoEntityInspection } from "src/gaokao/entity-registry";
import {
    formatEventConfirmation,
    GaokaoFeedback,
    GaokaoSubmissionGuard,
    getFollowUpGuidance,
    runScheduledReviewWorkflow,
} from "src/gaokao/feedback";
import {
    copyRecoveryChoice, copyRoundInput,
    GaokaoManager,
    RecordLearningEventResult,
    reviewIdentity,
    reviewResponseToRating,
    RoundCommitIO, RoundRecoveryChoice, RoundTarget,
} from "src/gaokao/gaokao-manager";
import { LearningEvent, LearningEventInput, ReviewRating } from "src/gaokao/learning-event";
import { reviewBody, RoundCompletionInput, sameRoundData } from "src/gaokao/review-flow";
import { GaokaoSubject } from "src/gaokao/schema";
import { t } from "src/lang/helpers";
import SRPlugin from "src/main";
import { Note } from "src/note/note";
import { NoteFileLoader } from "src/note/note-file-loader";
import { NoteReviewQueue } from "src/note/note-review-queue";
import { SRAlgorithmType } from "src/scheduling/algorithms/base/isr-algorithm";
import { ReviewResponse } from "src/scheduling/algorithms/base/repetition-item";
import { SRAlgorithm } from "src/scheduling/algorithms/base/sr-algorithm";
import { SrsAlgorithmFsrs } from "src/scheduling/algorithms/fsrs/sr-algorithm-fsrs";
import { ObsidianVaultNoteLinkInfoFinder } from "src/scheduling/algorithms/osr/obsidian-vault-notelink-info-finder";
import { SRAlgorithmOsr } from "src/scheduling/algorithms/osr/srs-algorithm-osr";

export interface GaokaoReviewFeedbackRequest {
    notePath: string;
    subject: GaokaoSubject;
    rating: ReviewRating;
    visibleRating: string;
}

export type GaokaoReviewFeedbackProvider = (
    request: GaokaoReviewFeedbackRequest,
) => Promise<GaokaoFeedback | null>;

/**
 * Manages all the data related systems of the Spaced Repetition plugin and exposes them to the other parts of the plugin.
 *
 * This includes the plugin data, the OSR app core, and the scheduling data repository.
 */
export class DataManager {
    private plugin: SRPlugin;
    public pluginDataManager: PluginDataManager; // TODO: Refactor so that the plugin data manager and the settings manager are separate from the data manager
    public settingsManager: SettingsManager; // TODO: Refactor so that the plugin data manager and the settings manager are separate from the data manager
    private _osrCore: OsrCore | null = null;
    private _syncLock = false;
    private vaultSyncFailed = false;
    public readonly gaokaoManager: GaokaoManager;
    private gaokaoReviewFeedbackProvider: GaokaoReviewFeedbackProvider | null = null;
    private readonly gaokaoReviewSubmissionGuard = new GaokaoSubmissionGuard();
    private roundEntry: ((entityId: string, userRating?: ReviewRating) => Promise<void>) | null = null;
    private roundActionValidator: ((target: RoundTarget, input: RoundCompletionInput) => Promise<void>) | null = null;
    private roundScheduleQueue: Promise<void> = Promise.resolve();

    constructor(
        plugin: SRPlugin,
        pluginDataManager: PluginDataManager,
        settingsManager: SettingsManager,
    ) {
        this.plugin = plugin;
        this.pluginDataManager = pluginDataManager;
        this.settingsManager = settingsManager;
        this.gaokaoManager = new GaokaoManager({
            getData: () => this.pluginDataManager.pluginData.gaokao,
            transact: async (operation) => await this.pluginDataManager.withGaokaoTransaction(
                operation, (path) => this.watchNote(path),
            ),
        });
    }

    // The final plugin-data read must not silently invalidate a note just
    // checked from disk. Obsidian's TFile and its stat are mutable objects.
    private watchNote(path: string): () => void {
        const vault = this.plugin.app.vault;
        const note = vault.getAbstractFileByPath(path);
        if (!(note instanceof TFile)) throw new StaleReviewError("记录目标已不可用。");
        const mtime = note.stat?.mtime;
        const size = note.stat?.size;
        return () => {
            if (vault.getAbstractFileByPath(path) !== note || note.path !== path ||
                note.stat?.mtime !== mtime || note.stat?.size !== size) {
                throw new StaleReviewError("保存期间原笔记已改变。");
            }
        };
    }

    /**
     * Checks if the data has been loaded.
     */
    isDataLoaded(): boolean {
        return this.pluginDataManager.isLoaded;
    }

    /**
     * Checks if the OSR app core has been loaded.
     */
    isOsrCoreLoaded(): boolean {
        return this._osrCore !== null;
    }

    // TODO: Remove once everything is migrated to the settings manager and plugin data manager
    get data(): PluginData {
        return this.pluginDataManager.pluginData;
    }

    set data(data: PluginData) {
        this.pluginDataManager.pluginData = data;
    }

    get osrCore(): OsrCore {
        if (this._osrCore === null) throw new Error("SR plugin or OSR core not initialized!!!");
        return this._osrCore;
    }

    set osrCore(osrCore: OsrCore) {
        this._osrCore = osrCore;
    }

    get syncLock(): boolean {
        return this._syncLock;
    }

    private intakeBusy = false;

    async withImageIntake(task: () => Promise<void>): Promise<void> {
        if (this.intakeBusy || this.todaySyncIssue || this.data.gaokao.pendingRoundCommit)
            throw new Error("正在同步、写入或恢复，请完成后重新核对。");
        this.intakeBusy = true;
        try {
            this.plugin.refreshGaokaoToday();
            await task();
        } finally {
            this.intakeBusy = false;
            this.plugin.refreshGaokaoToday();
        }
    }

    get todaySyncIssue(): string | undefined {
        if (this.intakeBusy) return "资料正在写入，请稍候。";
        if (this._syncLock) return "正在同步，请稍候。";
        if (this.vaultSyncFailed) return "同步失败，Today 暂无法核对权威排期；请重新同步。";
        return undefined;
    }

    /**
     * Loads the plugin data from the data.json from the plugin's folder.
     */
    loadData(): void {
        this.setupDataStoreAndAlgorithmInstances(this.settingsManager.settings);
    }

    /**
     * Initializes the OSR app core.
     *
     * @param {NoteReviewQueue} noteReviewQueue - The note review queue.
     * @param {() => void} onOsrVaultDataChanged - A callback function that is called when the OSR vault data changes.
     * @returns {Promise<void>} - A promise that resolves when the OSR app core is initialized.
     */
    async initOSRCore(
        noteReviewQueue: NoteReviewQueue,
        onOsrVaultDataChanged: () => Promise<void>,
    ): Promise<void> {
        const questionPostponementList: QuestionPostponementList = new QuestionPostponementList(
            this.pluginDataManager,
            this.settingsManager.settings,
            this.pluginDataManager.pluginData.buryList,
        );
        await questionPostponementList.clearIfNewDay(this.pluginDataManager.pluginData);

        this.osrCore = new OsrCore(
            questionPostponementList,
            new ObsidianVaultNoteLinkInfoFinder(this.plugin.app.metadataCache),
            this.settingsManager.settings,
            onOsrVaultDataChanged,
            noteReviewQueue,
            this.plugin.getObsidianRtlSetting(),
        );
    }

    async loadVault(): Promise<void> {
        if (this._syncLock) {
            return;
        }
        this._syncLock = true;

        try {
            this.plugin.refreshGaokaoToday();
            this.osrCore.loadInitialStateOfCore();

            const notes: TFile[] = this.plugin.app.vault.getMarkdownFiles();
            this.rebuildGaokaoIndex(notes);
            for (const noteFile of notes) {
                // Skip files in the note ignore folder
                if (
                    SettingsUtil.isPathInFoldersToIgnore(
                        this.settingsManager.settings,
                        noteFile.path,
                    )
                )
                    continue;

                const file: SRNoteTFile = this.createSRNoteTFile(noteFile);
                await this.osrCore.processFile(file);
            }

            await this.osrCore.finalizeLoad();
            this.vaultSyncFailed = false;
        } catch (error) {
            this.vaultSyncFailed = true;
            throw error;
        } finally {
            this._syncLock = false;
            this.plugin.refreshGaokaoToday();
        }
    }

    /**
     * Creates a SRNoteTFile object from a note file.
     *
     * @param {TFile} note - The note file.
     * @returns {SRNoteTFile} - The SRNoteTFile object.
     */
    createSRNoteTFile(note: TFile): SRNoteTFile {
        return new SRNoteTFile(
            this.plugin.app.vault,
            this.plugin.app.metadataCache,
            this.plugin.app.fileManager,
            note,
        );
    }

    rebuildGaokaoIndex(notes: TFile[] = this.plugin.app.vault.getMarkdownFiles()): void {
        this.gaokaoManager.rebuildIndex(
            notes.map((note) => ({
                path: note.path,
                frontmatter: this.plugin.app.metadataCache.getFileCache(note)?.frontmatter,
            })),
        );
    }

    updateGaokaoFile(note: TFile): void {
        if (note.extension !== "md") return;
        this.gaokaoManager.updateEntitySource(
            note.path,
            this.plugin.app.metadataCache.getFileCache(note)?.frontmatter,
        );
    }

    indexGaokaoFrontmatter(path: string, frontmatter: Record<string, unknown>): void {
        this.gaokaoManager.updateEntitySource(path, frontmatter);
    }

    removeGaokaoFile(path: string): void {
        this.gaokaoManager.removeEntitySource(path);
    }

    renameGaokaoFile(oldPath: string, newPath: string): void {
        this.gaokaoManager.renameEntitySource(oldPath, newPath);
    }

    inspectGaokaoFile(note: TFile): GaokaoEntityInspection {
        this.updateGaokaoFile(note);
        return this.gaokaoManager.inspect(note.path);
    }

    getGaokaoEventHistory(entityId: string): LearningEvent[] {
        return this.gaokaoManager.getHistory(entityId);
    }

    getGaokaoIdPaths(entityId: string): string[] {
        return this.gaokaoManager.getCandidatePaths(entityId);
    }

    getGaokaoKnowledgePoints() {
        return this.gaokaoManager.getKnowledgePoints();
    }

    getGaokaoEntities() {
        if (this.intakeBusy) throw Object.assign(new Error("资料正在写入。"), { reason: "busy" });
        return this.gaokaoManager.getEntities();
    }

    getGaokaoInspections(): GaokaoEntityInspection[] {
        return this.gaokaoManager.getInspections();
    }

    resolveGaokaoEntity(entityId: string) {
        return this.gaokaoManager.resolveEntity(entityId);
    }

    setGaokaoReviewFeedbackProvider(provider: GaokaoReviewFeedbackProvider): void {
        this.gaokaoReviewFeedbackProvider = provider;
    }

    setRoundEntry(
        entry: (entityId: string, userRating?: ReviewRating) => Promise<void>,
        validateAction: (target: RoundTarget, input: RoundCompletionInput) => Promise<void>,
    ): void {
        this.roundEntry = entry;
        this.roundActionValidator = validateAction;
    }

    async openRoundEntry(entityId: string, userRating?: ReviewRating): Promise<void> {
        if (!this.roundEntry) throw new Error("流程结果入口尚未就绪。");
        await this.roundEntry(entityId, userRating);
    }

    /** Rebuild the existing identity registry from persistent frontmatter, not stale metadata. */
    async resolveRoundTarget(entityId: string, includeBody = false): Promise<RoundTarget> {
        if (!this.isOsrCoreLoaded() || this.syncLock) throw new Error("原调度器尚未就绪或正在刷新。");
        const files = this.plugin.app.vault.getMarkdownFiles();
        const sources = [];
        for (const file of files) {
            const metadata = await this.createSRNoteTFile(file).readPersistentMetadata();
            sources.push({ path: file.path, frontmatter: metadata.frontmatter });
        }
        this.gaokaoManager.rebuildIndex(sources);
        const resolved = this.resolveGaokaoEntity(entityId);
        if (!resolved || this.getGaokaoIdPaths(entityId).length !== 1) throw new Error("gaokao_id 当前不唯一或无效。");
        return await this.readSelectedTarget(entityId, resolved.path, resolved.entity.subject, includeBody);
    }

    private async materialBody(file: TFile, text?: string): Promise<string> {
        return reviewBody(text ?? await this.plugin.app.vault.read(file));
    }

    private async readSelectedTarget(entityId: string, path: string, subject: string, includeBody = true): Promise<RoundTarget> {
        const file = this.plugin.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error("目标文件不可用。");
        const metadata = await this.createSRNoteTFile(file).readPersistentMetadata();
        this.assertRoundEligibility(file, entityId, metadata.frontmatter, metadata.tags);
        if (!subject || file.path !== path || metadata.frontmatter.subject !== subject) {
            throw new Error("目标路径或学科在核对期间改变。");
        }
        return { entityId, path, subject, schedule: readRoundScheduleFrontmatter(metadata.frontmatter),
            ...(includeBody && { body: await this.materialBody(file, metadata.text) }) };
    }

    private assertRoundEligibility(file: TFile, entityId: string, frontmatter: Record<string, unknown>, tags: string[]): void {
        if (this.plugin.app.vault.getAbstractFileByPath(file.path) !== file || frontmatter.gaokao_id !== entityId ||
            this.getGaokaoIdPaths(entityId).length !== 1 || this.resolveGaokaoEntity(entityId)?.path !== file.path) {
            throw new Error("实际写入边界的 Entity 身份或路径不符。");
        }
        if (SettingsUtil.isPathInFoldersToIgnore(this.settingsManager.settings, file.path) ||
            SettingsUtil.isAnyTagIgnoredForNotes(this.settingsManager.settings, tags) ||
            !SettingsUtil.isAnyTagANoteReviewTag(this.settingsManager.settings, tags)) {
            throw new Error("目标已移除复习标签或被忽略，不能当作未排期。");
        }
        if (frontmatter.status !== undefined && frontmatter.status !== "active") throw new Error("目标当前不是 active Entity。");
        if (frontmatter.entity_type === "resource_unit" &&
            (frontmatter.resource_status === "completed" || frontmatter.resource_status === "verified")) throw new Error("资源当前不属于可执行候选。");
    }

    private roundIO(): RoundCommitIO {
        return {
            readTarget: async (id) => await this.resolveRoundTarget(id, true),
            checkAction: async (target, input) => {
                if (!this.roundActionValidator) throw new Error("行动校验入口尚未就绪。");
                await this.roundActionValidator(target, input);
            },
            prepareSchedule: (target, response) => receiptFromSchedule(this.osrCore.prepareRoundSchedule(
                target.path, scheduleFromReceipt(target.schedule), response,
            )),
            readSelected: async (entityId, path, subject) => await this.readSelectedTarget(entityId, path, subject),
            writeSchedule: async (pending, subject, body) => {
                const { entity_id: entityId, source_path: path } = pending.event;
                if (!subject || !path) throw new Error("待核记录的学科或目标未确认。");
                const file = this.plugin.app.vault.getAbstractFileByPath(path);
                if (!(file instanceof TFile) || !pending.event.schedule_after) throw new Error("排期目标不可用。");
                const checkNote = this.watchNote(path);
                const srFile = this.createSRNoteTFile(file);
                const metadata = await srFile.readPersistentMetadata();
                if (body !== undefined && await this.materialBody(file, metadata.text) !== body)
                    throw new StaleReviewError("核对后的题面已改变，未写入排期。");
                if (file.path !== path || metadata.frontmatter.subject !== subject ||
                    metadata.frontmatter.gaokao_id !== entityId ||
                    !sameRoundData(readRoundScheduleFrontmatter(metadata.frontmatter), pending.schedule_before)) {
                    throw new Error("排期写入前目标或原排期已改变。");
                }
                const beforeIdentity = { ...metadata.frontmatter };
                for (const key of ["sr-due", "sr-interval", "sr-ease"]) delete beforeIdentity[key];
                await srFile.compareAndSetRoundSchedule(entityId, pending.schedule_before, pending.event.schedule_after, (frontmatter) => {
                    checkNote();
                    const currentIdentity = { ...frontmatter };
                    for (const key of ["sr-due", "sr-interval", "sr-ease"]) delete currentIdentity[key];
                    if (file.path !== path || frontmatter.subject !== subject || !sameRoundData(beforeIdentity, currentIdentity)) {
                        throw new Error("提交当下身份或非调度元数据已改变。");
                    }
                    this.assertRoundEligibility(file, entityId, frontmatter, metadata.tags);
                });
            },
            refresh: async (event, subject) => {
                const target = await this.resolveRoundTarget(event.entity_id);
                if (!subject || target.subject !== subject || target.path !== event.source_path ||
                    !sameRoundData(target.schedule, event.schedule_after)) throw new Error("已提交事件的目标或排期发生外部变化。");
                const file = this.plugin.app.vault.getAbstractFileByPath(target.path);
                const schedule = scheduleFromReceipt(target.schedule);
                if (!(file instanceof TFile) || !schedule) throw new Error("派生状态目标不可用。");
                const algorithm = SRAlgorithm.getInstance();
                algorithm.noteStats().setEaseForPath(file.path, schedule.latestEase);
                await this.osrCore.refreshAfterNoteSchedule(this.createSRNoteTFile(file), schedule, schedule, this.settingsManager.settings, true);
            },
        };
    }

    async completeRound(input: RoundCompletionInput) {
        const confirmed = copyRoundInput(input);
        const result = this.roundScheduleQueue.then(async () => sameRoundData(input, confirmed)
            ? await this.gaokaoManager.commitRound(confirmed, this.roundIO())
            : { status: "blocked" as const, issue: "排队期间确认内容已改变，请重新核对。" });
        this.roundScheduleQueue = result.then((): void => undefined, (): void => undefined);
        return await result;
    }

    async inspectRoundRecovery() { return await this.gaokaoManager.inspectRoundRecovery(this.roundIO()); }

    async recoverRound(eventId: string, choice: RoundRecoveryChoice) {
        const decision = copyRecoveryChoice(choice);
        const result = this.roundScheduleQueue.then(async () => sameRoundData(choice, decision)
            ? await this.gaokaoManager.recoverRound(eventId, decision, this.roundIO())
            : { status: "pending" as const, issue: "恢复确认内容有变，请重新核对。" });
        this.roundScheduleQueue = result.then((): void => undefined, (): void => undefined);
        return await result;
    }

    async recordGaokaoLearningEvent(
        note: TFile,
        input: Omit<LearningEventInput, "entity_id" | "source_path">,
    ): Promise<RecordLearningEventResult> {
        const selected = reviewIdentity(note.path, this.inspectGaokaoFile(note));
        return await this.gaokaoManager.recordForPath(selected.path, input,
            () => this.verifyHistoryTarget(note, selected));
    }

    /** Read the note from disk inside the serialized history write. */
    private async verifyHistoryTarget(
        note: TFile,
        selected: ReturnType<typeof reviewIdentity>,
        saved?: ReturnType<typeof receiptFromSchedule>,
    ): Promise<void> {
        const file = this.createSRNoteTFile(note);
        const { frontmatter } = await file.readPersistentMetadata();
        if (this.plugin.app.vault.getAbstractFileByPath(selected.path) !== note ||
            !file.matchesReviewTarget(selected, frontmatter) ||
            (saved && !sameRoundData(readRoundScheduleFrontmatter(frontmatter), saved))) {
            throw new StaleReviewError("保存时目标或排期已变更，未追加记录。");
        }
    }

    /**
     * Sets up the data store and algorithm instances based on the settings.
     *
     * @param {SRSettings} settings - The settings object.
     */
    setupDataStoreAndAlgorithmInstances(settings: SRSettings) {
        switch (settings.dataStore) {
            case StorageType.NOTES:
                DataStore.instance = new NotesDataStore(
                    settings,
                    new NoteDataFileModifier(this.plugin),
                );
                DataStoreAlgorithm.instance = new NoteDataStoreAlgorithmOsr(settings);
                break;
        }

        // TODO: Move this to the scheduling manager once it is implemented
        SRAlgorithm.instance =
            settings.algorithm === SRAlgorithmType.FSRS
                ? new SrsAlgorithmFsrs(settings)
                : new SRAlgorithmOsr(settings);
    }

    /**
     * Synchronizes the data with the Obsidian vault.
     *
     * @returns {Promise<void>} - A promise that resolves when the synchronization is complete.
     */
    async sync(): Promise<void> {
        if (this.osrCore === null) throw new Error("OSR app core not initialized!!!");
        if (this.syncLock) {
            return;
        }

        const now = window.moment(Date.now());
        this.osrCore.defaultTextDirection = this.plugin.getObsidianRtlSetting();

        await this.loadVault();

        if (this.settingsManager.settings.showSchedulingDebugMessages) {
            console.log(`SR: ${t("DECKS")}`, this.osrCore.reviewableDeckTree);
            console.log(
                "SR: " +
                    t("SYNC_TIME_TAKEN", {
                        t: Date.now() - now.valueOf(),
                    }),
            );
        }
    }

    /**
     * Loads a note from the Obsidian vault.
     *
     * @param {TFile} noteFile - The note file.
     * @returns {Promise<Note | null>} - A promise that resolves with the loaded note or null if not found.
     */
    async loadNote(noteFile: TFile): Promise<Note | null> {
        const loader: NoteFileLoader = new NoteFileLoader(this.settingsManager.settings);
        const srFile: ISRNoteTFile = this.createSRNoteTFile(noteFile);
        const folderTopicPath: TopicPath = TopicPath.getFolderPathFromFilename(
            srFile,
            this.settingsManager.settings,
        );

        const note: Note | null = await loader.load(
            this.createSRNoteTFile(noteFile),
            this.plugin.getObsidianRtlSetting(),
            folderTopicPath,
        );
        if (note && note.hasChanged) {
            await note.writeNoteFile(this.settingsManager.settings);
        }
        return note;
    }

    /**
     * Saves the review response for a note.
     *
     * @param {TFile} note - The note file.
     * @param {ReviewResponse} response - The review response.
     * @returns {Promise<void>} - A promise that resolves when the review response is saved.
     */
    async saveNoteReviewResponse(note: TFile, response: ReviewResponse): Promise<void> {
        const inspectionAtEntry = this.inspectGaokaoFile(note);
        if (inspectionAtEntry.status === "valid" && inspectionAtEntry.entity) {
            const id = inspectionAtEntry.entity.gaokao_id;
            const state = this.gaokaoManager.getRoundState(id);
            if (state.ok === false) { new Notice(state.issue, 10000); return; }
            if (state.state.cycleRef !== null || this.data.gaokao.pendingRoundCommit?.event.entity_id === id) {
                const userRating = reviewResponseToRating(response);
                if (userRating === null) { new Notice("流程内不能通过 Reset 绕过周期核对。", 10000); return; }
                await this.openRoundEntry(id, userRating);
                return;
            }
        } else if (inspectionAtEntry.status !== "ordinary") {
            new Notice("GAOKAO 身份无效或重复，停止评分。", 10000); return;
        }
        const selected = reviewIdentity(note.path, inspectionAtEntry);
        // Acquire before enqueueing. Within a serial queue two clicks never overlap.
        const enqueue = () => {
            const result = this.roundScheduleQueue.then(async () => {
                if (!sameRoundData(selected, reviewIdentity(note.path, this.inspectGaokaoFile(note)))) {
                    new Notice("等待期间复习目标已变更，未写入排期。请重新核对。", 10000);
                    return false;
                }
                return await this.saveLegacyNoteReviewResponse(note, response);
            });
            this.roundScheduleQueue = result.then((): void => undefined, (): void => undefined);
            return result;
        };
        const guarded = inspectionAtEntry.status === "valid"
            ? await this.gaokaoReviewSubmissionGuard.run(note.path, enqueue)
            : { status: "started" as const, value: await enqueue() };
        if (guarded.status === "duplicate") {
            new Notice("GAOKAO：本次复习正在记录，请勿重复提交。");
            return;
        }
        const completed = guarded.value;
        // Release the scheduling queue before navigation can offer pending recovery.
        if (completed && this.settingsManager.settings.autoNextNote) {
            await this.plugin.nextNoteReviewHandler.autoReviewNextNote();
        }
    }

    private async saveLegacyNoteReviewResponse(note: TFile, response: ReviewResponse): Promise<boolean> {
        // Recheck after waiting: a concurrent R1 may have joined this Entity to the flow.
        const current = this.inspectGaokaoFile(note);
        if (current.status !== "ordinary" && current.status !== "valid") {
            new Notice("等待期间 GAOKAO 身份变为无效或重复，停止旧评分。", 10000); return false;
        }
        if ((current.entity && this.data.gaokao.pendingRoundCommit?.event.entity_id === current.entity.gaokao_id) || (current.entity &&
            this.gaokaoManager.getHistory(current.entity.gaokao_id).some((event) => Object.prototype.hasOwnProperty.call(event, "cycle_ref")))) {
            new Notice("当前流程状态已改变，旧评分未执行。", 10000); return false;
        }
        if (this.osrCore === null) throw new Error("OSR app core not initialized!!!");
        if (this.plugin.nextNoteReviewHandler === null)
            throw new Error("Next note review handler not initialized!!!");

        const noteSrTFile = this.createSRNoteTFile(note);

        if (SettingsUtil.isPathInFoldersToIgnore(this.settingsManager.settings, note.path)) {
            new Notice(t("NOTE_IN_IGNORED_FOLDER"));
            return false;
        }

        const tags = noteSrTFile.getAllTagsFromCache();
        if (!SettingsUtil.isAnyTagANoteReviewTag(this.settingsManager.settings, tags)) {
            new Notice(t("PLEASE_TAG_NOTE"));
            return false;
        }

        const selected = reviewIdentity(note.path, current);
        const matches = (fm: Record<string, unknown>) =>
            this.plugin.app.vault.getAbstractFileByPath(selected.path) === note &&
            noteSrTFile.matchesReviewTarget(selected, fm);
        let saved: ReturnType<typeof receiptFromSchedule>;
        const schedule = () => this.osrCore.saveNoteReviewResponse(
            noteSrTFile, response, this.settingsManager.settings,
            async (before, calculate) => {
                const result = await noteSrTFile.commitLegacyReview(before, calculate, matches);
                saved = receiptFromSchedule(result);
                return result;
            },
        );
        try {
            const rating = reviewResponseToRating(response);
            if (rating === null || current.status === "ordinary") {
                await schedule();
                new Notice(t("RESPONSE_RECEIVED"));
                return true;
            }
            const entity = current.entity;
            const workflow = await runScheduledReviewWorkflow({
                schedule,
                captureFeedback: async () => {
                    if (this.gaokaoReviewFeedbackProvider === null) {
                        return null;
                    }
                    return await this.gaokaoReviewFeedbackProvider({
                        notePath: note.path,
                        subject: entity.subject,
                        rating,
                        visibleRating: this.getVisibleRating(response),
                    });
                },
                recordEvent: async (feedback): Promise<RecordLearningEventResult | null> => {
                    const actual = reviewIdentity(note.path, this.inspectGaokaoFile(note));
                    if (!sameRoundData(selected, actual)) {
                        throw new StaleReviewError("排期写入后复习目标或排期改变。未追加记录，请核对原记录，不要重复评分。");
                    }
                    return await this.gaokaoManager.recordReviewForPath(selected.path, response, feedback,
                        saved && (() => this.verifyHistoryTarget(note, selected, saved)));
                },
            });
            if (workflow.captureError !== undefined) {
                console.warn(
                    "GAOKAO: Optional feedback capture failed.",
                    workflow.captureError,
                );
            }
            this.showReviewRecordingResult(
                workflow.recordResult,
                entity.subject,
                rating,
                this.getVisibleRating(response),
                workflow.feedback,
            );
            return workflow.recordResult?.status === "recorded";
        } catch (error: unknown) {
            if (!(error instanceof StaleReviewError)) throw error;
            new Notice(error.message, 10000);
            return false;
        }
    }

    private showReviewRecordingResult(
        result: RecordLearningEventResult | null,
        subject: GaokaoSubject,
        rating: ReviewRating,
        visibleRating: string,
        feedback: GaokaoFeedback,
    ): void {
        if (result?.status === "recorded") {
            const confirmation = formatEventConfirmation("review", visibleRating, feedback);
            const guidance = getFollowUpGuidance(subject, rating, feedback.mistake_type);
            new Notice(`${confirmation}\n${guidance}`, 10000);
            return;
        }
        this.reportGaokaoEventResult(result);
        if (result === null || result.status === "ordinary") {
            new Notice(t("RESPONSE_RECEIVED"));
        }
    }

    private getVisibleRating(response: ReviewResponse): string {
        switch (response) {
            case ReviewResponse.Again:
                return this.settingsManager.settings.flashcardAgainText;
            case ReviewResponse.Hard:
                return this.settingsManager.settings.flashcardHardText;
            case ReviewResponse.Good:
                return this.settingsManager.settings.flashcardGoodText;
            case ReviewResponse.Easy:
                return this.settingsManager.settings.flashcardEasyText;
            case ReviewResponse.Reset:
                return "Reset";
        }
    }

    private reportGaokaoEventResult(result: RecordLearningEventResult | null): void {
        if (result === null || result.status === "recorded" || result.status === "ordinary") return;
        if (result.status === "invalid_entity") {
            new Notice(
                `GAOKAO event not recorded: ${result.inspection.issues
                    .map((issue) => issue.message)
                    .join(" ")}`,
                10000,
            );
        } else if (result.status === "invalid_event") {
            new Notice(
                `GAOKAO event not recorded: ${result.issues
                    .map((issue) => issue.message)
                    .join(" ")}`,
                10000,
            );
        } else {
            console.warn("GAOKAO: Review was scheduled, but its learning event was not persisted.");
            new Notice(
                "GAOKAO: Review was scheduled, but its learning event was not persisted.",
                10000,
            );
        }
    }

    /**
     * Saves the plugin data.
     *
     * @returns {Promise<void>} - A promise that resolves when the plugin data is saved.
     */
    async savePluginData(): Promise<void> {
        try {
            await this.pluginDataManager.savePluginData();
        } catch (error) {
            console.warn("DataManager: Error saving plugin data", error);
        }
    }
}
