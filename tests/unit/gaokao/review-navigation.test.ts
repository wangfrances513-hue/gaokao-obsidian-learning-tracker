/* eslint-disable camelcase -- Synthetic entry-point fixtures only. */
import { TFile } from "obsidian";

import { OsrCore } from "src/data/core";
import { DataManager } from "src/data/data-manager";
import { readRoundScheduleFrontmatter, SRNoteTFile } from "src/data/data-structures/file/note-file";
import { PluginDataManager } from "src/data/plugin-data-manager";
import { DEFAULT_SETTINGS } from "src/data/settings";
import { GaokaoManager, GaokaoPluginData, RoundTarget } from "src/gaokao/gaokao-manager";
import { LearningEvent } from "src/gaokao/learning-event";
import { RoundCompletionInput, RoundState } from "src/gaokao/review-flow";
import { GaokaoWorkflowManager } from "src/gaokao/workflow-manager";
import { NextNoteReviewHandler } from "src/note/next-note-review-handler";
import { ReviewResponse } from "src/scheduling/algorithms/base/repetition-item";
import { SRAlgorithm } from "src/scheduling/algorithms/base/sr-algorithm";
import { GaokaoEventTypeModal, GaokaoFeedbackModal, GaokaoRoundChoiceModal, GaokaoRoundResultModal } from "src/ui/obsidian-ui-components/modals/gaokao-workflow-modal";

jest.mock("obsidian", () => ({
    TFile: class MockTFile {}, TFolder: class MockTFolder {}, MarkdownView: class MockMarkdownView {},
    Notice: jest.fn(), normalizePath: (path: string) => path,
    getFrontMatterInfo: () => ({ contentStart: 0 }),
}));
jest.mock("src/lang/helpers", () => ({ t: (key: string) => key }));
jest.mock("src/parser", () => ({ setDebugParser: jest.fn() }));
jest.mock("src/gaokao/image-evidence", () => ({}));
jest.mock("src/ui/obsidian-ui-components/modals/review-deck-selection-modal", () => ({ ReviewDeckSelectionModal: jest.fn() }));
jest.mock("src/ui/obsidian-ui-components/modals/gaokao-image-evidence-modal", () => ({ GaokaoImageEvidenceModal: {} }));
jest.mock("src/ui/obsidian-ui-components/modals/gaokao-workflow-modal", () => ({
    GaokaoEventTypeModal: { choose: jest.fn() }, GaokaoFeedbackModal: { capture: jest.fn() },
    GaokaoRoundChoiceModal: { choose: jest.fn() }, GaokaoRoundResultModal: jest.fn().mockImplementation(() => ({ open: jest.fn() })),
}));

describe("T24 whole-note shortcut and auto-next routes", () => {
    test.each([ReviewResponse.Again, ReviewResponse.Hard, ReviewResponse.Good, ReviewResponse.Easy])("existing shortcut %s reaches shared flow entry before any legacy scheduling", async (response) => {
        const entry = jest.fn(async (_id: string, _rating?: unknown): Promise<void> => undefined);
        const legacy = jest.fn(async (): Promise<void> => undefined);
        const manager: DataManager = Object.assign(Object.create(DataManager.prototype), {
            inspectGaokaoFile: () => ({ status: "valid", entity: { gaokao_id: "synthetic" } }),
            gaokaoManager: { getRoundState: () => ({ ok: true, state: { round: "R4", cycleRef: "prior" } }) },
            roundEntry: entry, saveLegacyNoteReviewResponse: legacy,
            pluginDataManager: { pluginData: { gaokao: { version: 2, learningEvents: [] } } },
        });
        await manager.saveNoteReviewResponse({ path: "synthetic.md" } as TFile, response);
        expect(entry).toHaveBeenCalledTimes(1);
        expect(entry.mock.calls[0][0]).toBe("synthetic");
        expect(legacy).not.toHaveBeenCalled();
    });
    test("ordinary note still uses its original scheduling path, even with another entity's pending", async () => {
        const legacy = jest.fn(async (): Promise<void> => undefined);
        const manager: DataManager = Object.assign(Object.create(DataManager.prototype), {
            inspectGaokaoFile: () => ({ status: "ordinary" }), roundScheduleQueue: Promise.resolve(),
            saveLegacyNoteReviewResponse: legacy,
            pluginDataManager: { pluginData: { gaokao: { pendingRoundCommit: { event: { entity_id: "another" } } } } },
        });
        const file = { path: "ordinary.md" } as TFile;
        await manager.saveNoteReviewResponse(file, ReviewResponse.Good);
        expect(legacy).toHaveBeenCalledWith(file, ReviewResponse.Good);
    });
    test("auto-next delegates flow items instead of opening an R4/R5 Entity", async () => {
        const file = { path: "flow.md" } as TFile;
        const openFile = jest.fn(async (): Promise<void> => undefined);
        const route = jest.fn(async () => true);
        const names = Object.assign(["review"], { contains: (name: string) => name === "review" });
        const queue = { reviewDeckNameList: names, reviewDecks: new Map([["review", { determineNextNote: () => ({ tfile: file }) }]]) };
        const handler = new NextNoteReviewHandler({ workspace: { getLeaf: () => ({ openFile }) } } as never,
            { autoNextNote: true, openRandomNote: false } as never, queue as never, route);
        await handler.autoReviewNextNote();
        expect(route).toHaveBeenCalledWith(file); expect(openFile).not.toHaveBeenCalled();
        route.mockResolvedValue(false);
        await handler.openNote("review", file);
        expect(openFile).toHaveBeenCalledWith(file);
    });
    test("auto-next releases the scheduling queue before an explicit pending recovery", async () => {
        const recovery = jest.fn(async () => ({ status: "committed", event: { event_id: "fixed" } }));
        const manager: DataManager = Object.assign(Object.create(DataManager.prototype), {
            inspectGaokaoFile: () => ({ status: "ordinary" }), roundScheduleQueue: Promise.resolve(),
            saveLegacyNoteReviewResponse: jest.fn(async () => true),
            settingsManager: { settings: { autoNextNote: true } },
            gaokaoManager: { recoverRound: recovery }, roundIO: () => ({}),
        });
        const navigate = jest.fn(async () => { await manager.recoverRound("fixed", "record"); });
        Object.assign(manager, { plugin: { nextNoteReviewHandler: { autoReviewNextNote: navigate } } });
        await manager.saveNoteReviewResponse({ path: "ordinary.md" } as TFile, ReviewResponse.Good);
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(recovery).toHaveBeenCalledWith("fixed", "record", {});
    });
});

describe("T15 T16 durable identity and scheduling readiness", () => {
    function targetHarness() {
        const file = Object.assign(new TFile(), { path: "synthetic.md", basename: "Synthetic", extension: "md" });
        const frontmatter = { gaokao_id: "synthetic", entity_type: "knowledge_point", subject: "数学" };
        const metadata = { text: "synthetic", frontmatter, tags: ["#review"] };
        const read = jest.fn(async () => metadata);
        const files = [file];
        const registry = new GaokaoManager({ getData: () => ({ version: 2, learningEvents: [] }),
            transact: async () => { throw new Error("Read-only target resolution must not save"); } });
        const manager: DataManager = Object.assign(Object.create(DataManager.prototype), {
            isOsrCoreLoaded: () => true, _syncLock: false, gaokaoManager: registry,
            settingsManager: { settings: { ...DEFAULT_SETTINGS, tagsToReview: ["#review"] } },
            createSRNoteTFile: () => ({ readPersistentMetadata: read }),
            plugin: { app: { vault: { getMarkdownFiles: () => files,
                getAbstractFileByPath: (path: string) => files.find((item) => item.path === path) ?? null } } },
        });
        return { manager, metadata, read, files };
    }
    test.each(["core", "sync"])("unready %s does not interpret an empty queue as unscheduled", async (reason) => {
        const h = targetHarness();
        if (reason === "core") Object.assign(h.manager, { isOsrCoreLoaded: () => false });
        else Object.assign(h.manager, { _syncLock: true });
        await expect(h.manager.resolveRoundTarget("synthetic")).rejects.toThrow(/就绪|刷新/);
        expect(h.read).not.toHaveBeenCalled();
    });
    test("removed review tags and freshly discovered duplicate IDs block the target", async () => {
        const h = targetHarness();
        await expect(h.manager.resolveRoundTarget("synthetic")).resolves.toMatchObject({ schedule: null });
        h.metadata.tags = [];
        await expect(h.manager.resolveRoundTarget("synthetic")).rejects.toThrow(/标签/);
        h.metadata.tags = ["#review"];
        h.files.push(Object.assign(new TFile(), { path: "duplicate.md", basename: "Duplicate", extension: "md" }));
        await expect(h.manager.resolveRoundTarget("synthetic")).rejects.toThrow(/唯一|无效/);
    });
});

function workflowHarness(round: "R1" | "R4" = "R1") {
    const file = Object.assign(new TFile(), { path: "synthetic.md", basename: "Synthetic", extension: "md" });
    const text = "# Synthetic\n\n## Source\nPrinted paper A, Q3\n\n## Prompt\nAttempt Q3 on paper.\n";
    const state: RoundState = { round, cycleRef: round === "R1" ? null : "prior", tail: null };
    const plugin = {
        register: jest.fn(), refreshGaokaoToday: jest.fn(), isInitialized: true,
        app: { vault: { getAbstractFileByPath: () => file, read: jest.fn(async () => text) }, workspace: { getActiveFile: () => file } },
        dataManager: { data: { gaokao: { learningEvents: [] as LearningEvent[] }, settings: { autoNextNote: false } },
            gaokaoManager: { getRoundState: () => ({ ok: true, state }) },
            resolveRoundTarget: jest.fn(async (): Promise<RoundTarget> => ({ entityId: "synthetic", path: file.path, schedule: null })),
            resolveGaokaoEntity: () => ({ path: file.path, entity: { gaokao_id: "synthetic", subject: "数学" } }),
            getGaokaoEventHistory: (): LearningEvent[] => [],
            completeRound: jest.fn(async () => ({ status: "committed", event: { event_id: "fixed" } })),
        },
    };
    return { plugin, file, text, state, manager: new GaokaoWorkflowManager(plugin as never) };
}

describe("T19 T21 R1 material and target confirmation", () => {
    test("R1 reads only linked Entity material, and does not create sources/events in validation", async () => {
        const h = workflowHarness();
        const input: RoundCompletionInput = { entityId: "synthetic", expectedCycleRef: null, expectedPath: h.file.path, expectedSubject: "数学",
            expectedSourceText: h.text, actionConfirmed: true };
        await expect(h.manager.validateRoundAction({ entityId: "synthetic", path: h.file.path, schedule: null }, input)).resolves.toBeUndefined();
        expect(h.plugin.dataManager.completeRound).not.toHaveBeenCalled();
        h.plugin.app.vault.read.mockResolvedValue("# Synthetic\n");
        await expect(h.manager.validateRoundAction({ entityId: "synthetic", path: h.file.path, schedule: null }, input)).rejects.toThrow(/来源|题面/);
    });
    test("changed material or displayed subject invalidates R1 confirmation", async () => {
        const h = workflowHarness();
        const target: RoundTarget = { entityId: "synthetic", path: h.file.path, schedule: null };
        const input: RoundCompletionInput = { entityId: "synthetic", expectedCycleRef: null, expectedPath: h.file.path, expectedSubject: "数学", expectedSourceText: h.text, actionConfirmed: true };
        h.plugin.app.vault.read.mockResolvedValue(h.text + "new material");
        await expect(h.manager.validateRoundAction(target, input)).rejects.toThrow(/改变/);
        await expect(h.manager.validateRoundAction(target, { ...input, expectedSubject: "物理" })).rejects.toThrow(/学科/);
    });
    test("R4 result entry opens no original Entity and binds the expected predecessor", async () => {
        const h = workflowHarness("R4");
        await h.manager.openRoundEntry("synthetic", "hard");
        const calls = jest.mocked(GaokaoRoundResultModal).mock.calls;
        const options = calls[calls.length - 1][1];
        expect(options).toMatchObject({ entityId: "synthetic", state: { round: "R4", cycleRef: "prior" }, userRating: "hard" });
        expect(h.plugin.dataManager.completeRound).not.toHaveBeenCalled();
        expect(GaokaoRoundChoiceModal.choose).not.toHaveBeenCalled();
    });
});

describe("Today independent prompt handoff", () => {
    function setup() {
        const file = Object.assign(new TFile(), { path: "Synthetic.md", basename: "Synthetic" });
        const leaf = { openFile: jest.fn() };
        const schedule = { due: "2000-01-01", interval: 2, ease: 250 };
        const raw = "# Synthetic\n## Source\n[[annotated.pdf]]\n## Prompt\nWrite your own answer.\n**重点任务**：hidden focus\n## Cues\n- time\n- place\n- person\n## Detailed Solution\nhidden key";
        const item = { entityId:"synthetic", path:file.path, subject:"生物", round:"R2", cycleRef:"c1", dueUnix: new Date(2000,0,1).getTime() };
        const data = {
            data:{ gaokao:{} }, isOsrCoreLoaded:()=>true,
            resolveRoundTarget:async () => ({ entityId:item.entityId, path:file.path, schedule }),
            resolveGaokaoEntity:()=>({path:file.path,entity:{subject:"生物"}}),
            gaokaoManager:{getRoundState:()=>({ok:true,state:{round:"R2",cycleRef:"c1",tail:{schedule_after:schedule}}})},
            getGaokaoEventHistory:():LearningEvent[]=>[], completeRound:jest.fn(),
        };
        const vault = { getAbstractFileByPath:()=>file, read:jest.fn(async()=>raw) };
        const plugin = {register:jest.fn(), dataManager:data, app:{workspace:{activeLeaf:leaf},vault}};
        const mgr = new GaokaoWorkflowManager(plugin as never);
        const button = document.body.appendChild(document.createElement("button"));
        const host = {leaf,current:jest.fn(()=>true),onLeave:jest.fn(),show:jest.fn((_text:string,_action:()=>Promise<void>)=>button)};
        const open = () => mgr.openTodayPractice(item as never, host as never);
        return { open, item, host, button, leaf, data, vault, raw };
    }
    beforeEach(() => jest.clearAllMocks());
    afterEach(() => document.body.replaceChildren());

    test("only the prepared text reaches the view, the normal result dialog waits for an attempt",async()=>{
        const h=setup();
        await h.open();
        expect(h.host.show.mock.calls[0][0]).toBe("Write your own answer.");
        expect(h.leaf.openFile).not.toHaveBeenCalled();
        expect(GaokaoRoundResultModal).not.toHaveBeenCalled();
        await h.host.show.mock.calls[0][1]();
        expect(GaokaoRoundResultModal).toHaveBeenCalledTimes(1);
        expect(h.data.completeRound).not.toHaveBeenCalled();
    });

    test.each(["changed text","left","removed","refresh","new round","pending receipt"])("cannot record after %s",async reason=>{
        const h=setup();
        await h.open();
        if(reason==="changed text") h.vault.read.mockResolvedValue(h.raw+"\nnew");
        if(reason==="left") h.host.onLeave.mock.calls[0][0]();
        if(reason==="removed") h.button.remove();
        if(reason==="refresh") h.host.current.mockReturnValue(false);
        if(reason==="new round") Object.assign(h.data.gaokaoManager,{getRoundState:()=>({ok:true,state:{round:"R3",cycleRef:"c2"}})});
        if(reason==="pending receipt") Object.assign(h.data.data.gaokao,{pendingRoundCommit:{}});
        await h.host.show.mock.calls[0][1]();
        expect(GaokaoRoundResultModal).not.toHaveBeenCalled();
        expect(h.data.completeRound).not.toHaveBeenCalled();
    });

    test.each(["cycle","subject","path","pending","moved","due","embedded","image","marker"])("reject %s without editor fallback",async reason=>{
        const h=setup();
        if(reason==="cycle") h.item.cycleRef="old";
        if(reason==="subject") h.item.subject="数学";
        if(reason==="path") h.item.path="other.md";
        if(reason==="pending") Object.assign(h.data.data.gaokao,{pendingRoundCommit:{}});
        if(reason==="moved") h.host.current.mockReturnValue(false);
        if(reason==="due") h.item.dueUnix+=86400000;
        if(reason==="embedded") h.vault.read.mockResolvedValue(h.raw.replace("Write","![[x.pdf]] Write"));
        if(reason==="image") h.vault.read.mockResolvedValue(h.raw.replace("Write","见下图 Write"));
        if(reason==="marker") h.vault.read.mockResolvedValue(h.raw.replace("Write","提示：x\nWrite"));
        await expect(h.open()).rejects.toThrow();
        expect(h.host.show).not.toHaveBeenCalled();
        expect(h.leaf.openFile).not.toHaveBeenCalled();
    });
});

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const id = "synthetic-target";
const path = "Synthetic.md";
const source = "# Synthetic\n## Source\nPaper A\n## Prompt\nQuestion 1";
const before = { due: "2024-03-01", interval: 3, ease: 250 };
const after = { due: "2024-03-05", interval: 4, ease: 250 };

// Use the actual serialized store, registry, workflow checks, schedule CAS and recovery UI caller.
// Only host storage, presentation readiness, scheduling arithmetic and derived refresh are doubles.
async function setup(round: number, fault: string) {
    const history: LearningEvent[] = (["study", "review", "review"] as const).slice(0, round - 1).map((event_type, i) => ({
        event_id: "prior-" + i, cycle_ref: i ? "prior-" + (i - 1) : null, entity_id: id,
        timestamp: "2024-03-01T00:00:00Z", event_type, schedule_after: before, source_path: path,
        ...(round === 5 && i === 2 ? { rating: "good" as const } : {}),
    }));
    const input: RoundCompletionInput = {
        entityId: id, expectedPath: path, expectedSubject: "数学", expectedSourceText: source,
        expectedCycleRef: history.slice(-1)[0]?.event_id ?? null, expectedSchedule: round === 1 ? null : clone(before),
        actionConfirmed: true, subjectConfirmed: true, originalRetained: true, sourceConfirmed: true,
        presentationConfirmed: true, resultChecked: true, isolatedConfirmed: true, unregisteredActivityConfirmed: true,
        ...(round < 4 ? {} : { evidence: { ref: "Paper A Q1", performed_at: "2024-03-01T01:00:00Z",
            ...(round === 5 ? { mode: "isolated" as const } : {}) } }),
    };
    const fm: Record<string, unknown> & { subject: string } = {
        gaokao_id: id, entity_type: "problem_case", subject: "数学", status: "active",
        ...(round === 1 ? {} : { "sr-due": before.due, "sr-interval": before.interval, "sr-ease": before.ease }),
    };
    const file = Object.assign(new TFile(), { path });
    const trace: string[] = [];
    let disk: { gaokao: GaokaoPluginData } = { gaokao: { version: 2, learningEvents: clone(history) } };
    function edit(stage: string) {
        if (stage !== fault) return;
        fault = "";
        fm.subject = "物理";
    }
    let afterReads = 0;
    const note = new SRNoteTFile({} as never, {} as never, {
        processFrontMatter: (_file: TFile, callback: (value: Record<string, unknown>) => void) => {
            if (fault === "interrupt") { fault = ""; throw new Error("interrupted"); }
            edit("CAS");
            callback(fm);
            trace.push("schedule-" + fm.subject);
            edit("after CAS");
            return Promise.resolve();
        },
    } as never, file);
    Object.assign(note, {
        readPersistentMetadata: () => {
            const frontmatter = clone(fm);
            if (fm["sr-interval"] === after.interval && ++afterReads === 2) edit("final read");
            return Promise.resolve({ frontmatter, tags: ["#review"] });
        },
    });
    const plugin = {
        register: jest.fn(), refreshGaokaoToday: jest.fn(),
        app: { vault: { getMarkdownFiles: () => [file], getAbstractFileByPath: (p: string) => p === file.path ? file : null,
            read: () => Promise.resolve(source) } },
        loadData: () => Promise.resolve(clone(disk)),
        saveData: (payload: { gaokao: GaokaoPluginData }) => {
            disk = clone(payload);
            trace.push(disk.gaokao.pendingRoundCommit ? "pending" : "event");
            if (disk.gaokao.pendingRoundCommit) edit("after pending");
            return Promise.resolve();
        },
    };
    let data: DataManager;
    let workflow: GaokaoWorkflowManager;
    async function reload() {
        const store = new PluginDataManager(plugin as never);
        await store.loadData();
        data = new DataManager(plugin as never, store, { settings: { ...DEFAULT_SETTINGS, tagsToReview: ["#review"] } } as never);
        Object.assign(plugin, { dataManager: data });
        Object.assign(data, { isOsrCoreLoaded: () => true, createSRNoteTFile: () => note });
        workflow = new GaokaoWorkflowManager(plugin as never);
        Object.assign(workflow, { presentation: { assertReady: () => Promise.resolve() } });
        data.setRoundEntry(() => Promise.resolve(), (target, request) => workflow.validateRoundAction(target, request));
        const io = data["roundIO"]();
        Object.assign(data, { roundIO: () => ({ ...io,
            prepareSchedule: () => { edit("prepare"); return clone(after); },
            refresh: () => { trace.push("refresh"); return Promise.resolve(); },
        }) });
        expect(data.gaokaoManager.getRoundState(id)).toMatchObject({ state: { round: "R" + round } });
    }
    await reload();
    edit("prior");
    return { input, trace, fm, history, reload, file, plugin, get data() { return data; }, get disk() { return disk.gaokao; },
        get workflow() { return workflow; } };
}

describe.each([1, 2, 3, 4, 5])("R%s confirmation identity", round => {
    test.each(["unchanged", "prior", "prepare"])("%s: zero writes on refusal, one success after correction", async stage => {
        const h = await setup(round, stage);
        if (stage !== "unchanged") {
            expect((await h.data.completeRound(h.input)).status).toBe("blocked");
            expect(h.trace).toEqual([]);
            expect(h.disk).toEqual({ version: 2, learningEvents: h.history });
            expect(readRoundScheduleFrontmatter(h.fm)).toEqual(h.input.expectedSchedule);
            h.fm.subject = "数学";
        }
        const pair = await Promise.all([h.data.completeRound(h.input), h.data.completeRound(h.input)]);
        expect(pair.map(x => x.status)).toEqual(["committed", "blocked"]);
        expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
        expect(h.disk.learningEvents).toHaveLength(h.history.length + 1);
    });

    test.each(["after pending", "CAS", "after CAS", "final read"])("%s: retain exact candidate across reload", async stage => {
        const h = await setup(round, stage);
        const landed = stage === "after CAS" || stage === "final read";
        expect((await h.data.completeRound(h.input)).status).toBe("pending");
        const pending = clone(h.disk.pendingRoundCommit);
        expect(Object.keys(pending).sort()).toEqual(["event", "schedule_before"]);
        expect(pending.event).not.toHaveProperty("subject");
        expect(h.fm.subject).toBe("物理");
        expect(readRoundScheduleFrontmatter(h.fm)).toEqual(landed ? after : h.input.expectedSchedule);
        expect(await h.data.inspectRoundRecovery()).toMatchObject({ position: "changed" });
        const eventId = pending.event.event_id;
        const action = landed ? "record" : "continue";
        expect((await h.data.recoverRound(eventId, action)).status).toBe("pending");
        await h.reload();
        expect(await h.data.inspectRoundRecovery()).toMatchObject({ position: "changed", verify: { action, round: "R" + round } });
        for (const choice of ["continue", "record"] as const) {
            expect((await h.data.recoverRound(eventId, choice)).status).toBe("pending");
        }
        const review = { action, reviewed: pending, originalSubject: "数学" } as const;
        expect((await h.data.recoverRound(eventId, review)).status).toBe("pending");
        expect(h.disk).toEqual({ version: 2, learningEvents: h.history, pendingRoundCommit: pending });
        expect(h.trace).toEqual(landed ? ["pending", "schedule-数学"] : ["pending"]);
        h.fm.subject = "数学";
        const stale = clone(pending);
        stale.event.source_path = "Other.md";
        expect((await h.data.recoverRound(eventId, { ...review, reviewed: stale })).status).toBe("pending");
        const pair = await Promise.all([h.data.recoverRound(eventId, review), h.data.recoverRound(eventId, review)]);
        expect(pair.map(x => x.status)).toEqual(["committed", "blocked"]);
        expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
        expect(h.disk).toEqual({ version: 2, learningEvents: [...h.history, pending.event] });
        expect(readRoundScheduleFrontmatter(h.fm)).toEqual(after);
    });

    test("ordinary same-session recovery needs no extra step", async () => {
        const h = await setup(round, "interrupt");
        expect((await h.data.completeRound(h.input)).status).toBe("pending");
        const { position, pending, verify } = await h.data.inspectRoundRecovery();
        expect(position).toBe("before");
        expect(verify).toBeUndefined();
        expect((await h.data.recoverRound(pending.event.event_id, "continue")).status).toBe("committed");
        expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
    });
});

test("recovery dialog after restart requires the original subject and permits cancellation", async () => {
    const h = await setup(4, "interrupt");
    expect((await h.data.completeRound(h.input)).status).toBe("pending");
    await h.reload();
    const choose = jest.spyOn(GaokaoRoundChoiceModal, "choose").mockClear();
    choose.mockResolvedValueOnce(null).mockResolvedValueOnce("物理").mockResolvedValueOnce("数学");
    await h.workflow.showRoundRecovery();
    expect(choose.mock.calls[0][2]).toContain("Paper A Q1");
    expect(choose.mock.calls[0][3].map(([value]) => value)).not.toContain("continue");
    await h.workflow.showRoundRecovery();
    expect(h.trace).toEqual(["pending"]);
    await h.workflow.showRoundRecovery();
    expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
});

describe.each(["scheduler", "transaction"])("%s queue", queue => {
    test.each(["subject", "path", "receipt", "activity"])("a changed %s cannot replace confirmation while queued", async field => {
        const h = await setup(4, "unchanged");
        const request = clone(h.input);
        const waiting = queue === "scheduler" ? h.data.completeRound(request)
            : h.data.gaokaoManager.commitRound(request, h.data["roundIO"]());
        if (field === "subject") { request.expectedSubject = "物理"; h.fm.subject = "物理"; }
        if (field === "path") request.expectedPath = "Other.md";
        if (field === "receipt") request.expectedSchedule.interval++;
        if (field === "activity") request.evidence.ref = "Paper B Q2";
        expect((await waiting).status).toBe("blocked");
        expect(h.trace).toEqual([]);
        expect(h.disk).toEqual({ version: 2, learningEvents: h.history });
        h.fm.subject = "数学";
        expect((await h.data.completeRound(h.input)).status).toBe("committed");
        expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
    });

    test("a queued re-verification cannot change to the newly edited subject", async () => {
        const h = await setup(4, "interrupt");
        await h.data.completeRound(h.input);
        await h.reload();
        const pending = clone(h.disk.pendingRoundCommit);
        const decision = { action: "continue" as const, reviewed: pending, originalSubject: "数学" };
        const waiting = queue === "scheduler" ? h.data.recoverRound(pending.event.event_id, decision)
            : h.data.gaokaoManager.recoverRound(pending.event.event_id, decision, h.data["roundIO"]());
        h.fm.subject = decision.originalSubject = "物理";
        expect((await waiting).status).toBe("pending");
        expect(h.trace).toEqual(["pending"]);
        expect(h.disk.pendingRoundCommit).toEqual(pending);
    });
});

test.each(["unchanged", "queued", "feedback", "ordinary"])(
    "whole-note review stays attached to the original action when the target is %s",
    async stage => {
        const h = await setup(1, "unchanged");
        const file = Object.assign(new TFile(), { path, extension: "md" });
        const applied: string[] = [];
        let current = stage === "ordinary" ? undefined : { ...h.fm };
        const replace = () => {
            current = { ...h.fm, gaokao_id: "new-target" };
            h.data.gaokaoManager.updateEntitySource(path, current);
        };
        Object.assign(h.data, {
            inspectGaokaoFile: () => {
                h.data.gaokaoManager.updateEntitySource(path, current);
                return h.data.gaokaoManager.inspect(path);
            },
            osrCore: {
                saveNoteReviewResponse: () => {
                    applied.push("scheduled");
                    if (stage === "ordinary") replace();
                    return Promise.resolve();
                },
            },
            createSRNoteTFile: () => ({ getAllTagsFromCache: () => ["#review"] }),
        });
        h.data.setGaokaoReviewFeedbackProvider(() => {
            if (stage === "feedback") replace();
            return Promise.resolve(null);
        });
        const waiting = h.data.saveNoteReviewResponse(file, ReviewResponse.Hard);
        if (stage === "queued") replace();
        await waiting;
        expect(applied).toEqual(stage === "queued" ? [] : ["scheduled"]);
        expect(h.disk.learningEvents.map(event => event.entity_id)).toEqual(
            stage === "unchanged" ? [id] : [],
        );
    },
);

test.each(["unchanged", "replacement", "subject", "type", "path", "switched", "state"])(
    "manual history stays with the target selected before the first dialog: %s",
    async change => {
        const h = await setup(1, "");
        Object.assign(h.file, { extension: "md" });
        let active = h.file;
        Object.assign(h.plugin.app, {
            workspace: { getActiveFile: () => active },
            metadataCache: { getFileCache: () => ({ frontmatter: h.fm }) },
        });
        jest.spyOn(GaokaoRoundChoiceModal, "choose").mockResolvedValueOnce("ordinary");
        jest.spyOn(GaokaoEventTypeModal, "choose").mockResolvedValueOnce("practice");
        jest.spyOn(GaokaoFeedbackModal, "capture").mockImplementationOnce(() => {
            if (change === "replacement") h.fm.gaokao_id = "replacement";
            if (change === "subject") h.fm.subject = "物理";
            if (change === "type") h.fm.entity_type = "knowledge_point";
            if (change === "state") h.fm.status = "archived";
            if (change === "path") h.file.path = "Moved.md";
            if (change === "switched") active = Object.assign(new TFile(), { path: "Other.md" });
            return Promise.resolve({ duration_minutes: 4 });
        });
        await h.workflow.recordLearningEventForCurrentNote();
        expect(h.disk.learningEvents.map(event => [event.entity_id, event.source_path, event.event_type]))
            .toEqual(change === "unchanged" ? [[id, path, "practice"]] : []);
    },
);

test.each([1, 2, 3, 4, 5])("R%s detects a change during the last disk comparison", async round => {
    const h = await setup(round, "");
    const load = h.plugin.loadData;
    h.plugin.loadData = () => {
        if (h.trace.join(",") === "pending,schedule-数学") h.fm.subject = "英语";
        return load();
    };
    const result = await h.data.completeRound(h.input);
    expect(h.fm.subject).toBe("英语");
    expect(result.status).toBe("pending");
    expect(h.disk.learningEvents).toEqual(h.history);
    expect(h.disk.pendingRoundCommit?.event.entity_id).toBe(id);
    expect(h.trace).toEqual(["pending", "schedule-数学"]);
});

test.each(["double click", "changed during save"])("whole-note write guard: %s", async mode => {
    const h = await setup(1, "");
    Object.assign(h.file, { extension: "md" });
    Object.assign(h.plugin.app, { metadataCache: { getFileCache: () => ({ frontmatter: h.fm }) } });
    const load = h.plugin.loadData;
    let reads = 0;
    h.plugin.loadData = () => {
        if (mode === "changed during save" && ++reads === 2) {
            h.fm.gaokao_id = "different-id";
            h.data.updateGaokaoFile(h.file);
        }
        return load();
    };
    const schedule = jest.fn(() => Promise.resolve());
    Object.assign(h.data, {
        osrCore: { saveNoteReviewResponse: schedule },
        createSRNoteTFile: () => ({ getAllTagsFromCache: () => ["#review"] }),
    });
    const click = () => h.data.saveNoteReviewResponse(h.file, ReviewResponse.Hard);
    if (mode === "double click") await Promise.all([click(), click()]);
    else await click();
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(h.disk.learningEvents.map(event => event.entity_id)).toEqual(mode === "double click" ? [id] : []);
});

test.each(["000000", "000001", "001000"])("v2 receipt ordering survives rollback: %s", async fraction => {
    const h = await setup(4, "");
    h.input.evidence.performed_at = "2024-03-01T00:00:00." + fraction + "Z";
    const result = await h.data.completeRound(h.input);
    // The previous reader orders links at millisecond precision. Never round the user's input.
    const writable = fraction === "001000";
    expect(result.status).toBe(writable ? "committed" : "blocked");
    expect(h.trace).toEqual(writable ? ["pending", "schedule-数学", "event", "refresh"] : []);
    if (writable) expect(h.disk.learningEvents.slice(-1)[0]?.evidence).toEqual(h.input.evidence);
});

test.each([
    "valid", "ordinary", "subject", "replacement", "type", "path", "schedule",
    "ordinary-to-review", "changed after feedback", "existing", "readback failed",
    "identity during append", "schedule during append",
])("the legacy writer checks durable identity and schedule for %s", async stage => {
    const ordinary = stage === "ordinary" || stage === "ordinary-to-review";
    const h = await setup(stage === "ordinary-to-review" ? 2 : 1, "unchanged");
    Object.assign(h.file, { extension: "md" });
    const durable: Record<string, unknown> = stage === "ordinary" ? {} : clone(h.fm);
    const external = { "sr-due": before.due, "sr-interval": before.interval, "sr-ease": before.ease };
    if (stage === "existing") Object.assign(durable, external);
    const cached = ordinary ? undefined : clone(durable);
    const cache = { getFileCache: () => ({ frontmatter: cached }) };
    Object.assign(h.plugin.app, { metadataCache: cache });
    const write = (_file: TFile, apply: (metadata: Record<string, unknown>) => void) => {
        if (stage === "subject") durable.subject = "物理";
        if (stage === "replacement") durable.gaokao_id = "new-target";
        if (stage === "type") durable.entity_type = "knowledge_point";
        if (stage === "path") h.file.path = "Moved.md";
        if (stage === "schedule") Object.assign(durable, external);
        apply(durable);
        h.trace.push("schedule");
        return Promise.resolve();
    };
    const note = new SRNoteTFile({} as never, cache as never, { processFrontMatter: write } as never, h.file);
    Object.assign(note, {
        getAllTagsFromCache: () => ["#review"],
        readPersistentMetadata: () => stage === "readback failed"
            ? Promise.reject(new Error("Read interrupted"))
            : Promise.resolve({ frontmatter: clone(durable), tags: ["#review"] }),
    });
    h.data.setGaokaoReviewFeedbackProvider(() => {
        if (stage === "changed after feedback") durable.subject = "生物";
        const load = h.plugin.loadData;
        let reads = 0;
        h.plugin.loadData = () => {
            if (++reads === 2) {
                if (stage === "identity during append") durable.gaokao_id = "changed";
                if (stage === "schedule during append") durable["sr-ease"] = 180;
            }
            return load();
        };
        return Promise.resolve(null);
    });
    const calculate = jest.fn(() => ({ dueDateAsUnix: Date.UTC(2026, 0, 2), interval: 2, latestEase: 240 }));
    const algorithm = jest.spyOn(SRAlgorithm, "getInstance").mockReturnValue({ noteCalcNewSchedule: calculate, noteCalcUpdatedSchedule: calculate } as never);
    Object.assign(h.data, {
        osrCore: Object.assign(Object.create(OsrCore.prototype) as OsrCore, {
            osrNoteGraph: {}, refreshAfterNoteSchedule: () => Promise.resolve(),
        }),
        createSRNoteTFile: () => note,
    });
    try {
        await h.data.saveNoteReviewResponse(h.file, ReviewResponse.Hard);
    } finally {
        algorithm.mockRestore();
    }
    const recorded = stage === "valid" || stage === "existing";
    const saved = recorded || [
        "ordinary", "changed after feedback", "readback failed", "identity during append", "schedule during append",
    ].includes(stage);
    expect(h.trace).toEqual(recorded ? ["schedule", "event"] : saved ? ["schedule"] : []);
    expect(calculate).toHaveBeenCalledTimes(saved ? 1 : 0);
    expect(readRoundScheduleFrontmatter(durable)).toEqual(saved
        ? { due: "2026-01-02", interval: 2, ease: stage === "schedule during append" ? 180 : 240 }
        : stage === "schedule" ? before : h.input.expectedSchedule);
    expect(h.disk.learningEvents.length - h.history.length).toBe(recorded ? 1 : 0);
});

test.each(["normal", "identity", "subject", "status", "identity during append", "unrelated schedule"])(
    "manual history checks the saved note independently of cache notifications: %s",
    async stage => {
        const h = await setup(1, "");
        Object.assign(h.file, { extension: "md" });
        const cached = clone(h.fm);
        Object.assign(h.plugin.app, {
            workspace: { getActiveFile: () => h.file },
            metadataCache: { getFileCache: () => ({ frontmatter: cached }) },
        });
        jest.spyOn(GaokaoRoundChoiceModal, "choose").mockResolvedValueOnce("ordinary");
        jest.spyOn(GaokaoEventTypeModal, "choose").mockResolvedValueOnce("practice");
        jest.spyOn(GaokaoFeedbackModal, "capture").mockImplementationOnce(() => {
            if (stage === "identity") h.fm.gaokao_id = "changed";
            if (stage === "subject") h.fm.subject = "语文";
            if (stage === "status") h.fm.status = "paused";
            if (stage === "unrelated schedule") {
                Object.assign(h.fm, { "sr-due": before.due, "sr-interval": before.interval, "sr-ease": before.ease });
            }
            const load = h.plugin.loadData;
            let reads = 0;
            h.plugin.loadData = () => {
                if (++reads === 2 && stage === "identity during append") h.fm.gaokao_id = "changed";
                return load();
            };
            return Promise.resolve({ duration_minutes: 4 });
        });
        await h.workflow.recordLearningEventForCurrentNote();
        const recorded = stage === "normal" || stage === "unrelated schedule";
        expect(h.trace).toEqual(recorded ? ["event"] : []);
        expect(h.disk.learningEvents.map(event => [event.entity_id, event.event_type, event.duration_minutes]))
            .toEqual(recorded ? [[id, "practice", 4]] : []);
        expect(readRoundScheduleFrontmatter(h.fm)).toEqual(stage === "unrelated schedule" ? before : null);
    },
);

test("a note changing during the final history comparison cannot receive a pending write", async () => {
    const h = await setup(1, "");
    Object.assign(h.file, { stat: { size: 123, mtime: 10, ctime: 1 } });
    const load = h.plugin.loadData;
    let reads = 0;
    h.plugin.loadData = () => {
        if (++reads === 3) h.file.stat.mtime++;
        return load();
    };
    const result = await h.data.completeRound(h.input);
    expect(h.file.stat.mtime).toBe(11);
    expect(result.status).toBe("pending");
    expect(h.trace).toEqual([]);
    expect(h.disk).toEqual({ version: 2, learningEvents: [] });
});

describe.each([1, 2, 3])("R%s material continuity", (round) => {
    test.each(["preflight", "pending", "schedule"])("changed during %s keeps history intact", async (stage) => {
        const h = await setup(round, "");
        const load = h.plugin.loadData;
        let reads = 0;
        h.plugin.loadData = () => {
            if (stage === "preflight" && ++reads === 2) {
                h.plugin.app.vault.read = () => Promise.resolve(source.replace("Question 1", "Question 2"));
            }
            return load();
        };
        if (stage !== "preflight") {
            h.plugin.app.vault.read = () => Promise.resolve(h.trace.some(x => x.startsWith(stage))
                ? source.replace("Paper A", "Paper B") : source);
        }
        expect((await h.data.completeRound(h.input)).status).toBe("pending");
        expect(h.disk.learningEvents).toEqual(h.history);
        expect(h.trace).toEqual(stage === "preflight" ? [] : stage === "pending"
            ? ["pending"] : ["pending", "schedule-数学"]);
        expect(Boolean(h.disk.pendingRoundCommit)).toBe(stage !== "preflight");
        expect(JSON.stringify(h.disk)).not.toContain("Question 1");
        if (stage !== "preflight") {
            expect((await h.data.inspectRoundRecovery()).position).toBe("changed");
            h.plugin.app.vault.read = () => Promise.resolve(source);
            const action = stage === "pending" ? "continue" : "record";
            expect((await h.data.recoverRound(h.disk.pendingRoundCommit.event.event_id, action)).status).toBe("committed");
            expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
        }
    });

    test("after restart the original subject cannot approve a changed question", async () => {
        const h = await setup(round, "interrupt");
        await h.data.completeRound(h.input);
        await h.reload();
        jest.spyOn(GaokaoRoundChoiceModal, "choose").mockImplementationOnce(() => {
            h.plugin.app.vault.read = () => Promise.resolve(source.replace("Question 1", "Question 2"));
            return Promise.resolve("数学");
        });
        await h.workflow.showRoundRecovery();
        expect(h.trace).toEqual(["pending"]);
        expect(h.disk.learningEvents).toEqual(h.history);
        expect(h.disk.pendingRoundCommit).toBeDefined();
        h.plugin.app.vault.read = () => Promise.resolve(source);
        jest.spyOn(GaokaoRoundChoiceModal, "choose").mockResolvedValueOnce("数学");
        await h.workflow.showRoundRecovery();
        expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
    });
});

test("two recovery dialogs keep separate snapshots and the original v2 inspection shape", async () => {
    const h = await setup(1, "interrupt");
    await h.data.completeRound(h.input);
    await h.reload();
    const first = await h.data.inspectRoundRecovery();
    expect(first.verify).toEqual({ action: "continue", round: "R1" });
    h.plugin.app.vault.read = () => Promise.resolve(source.replace("Question 1", "Question 2"));
    const other = await h.data.inspectRoundRecovery();
    expect(other.verify).toEqual(first.verify);
    expect(other.pending).toEqual(first.pending);
    const eventId = first.pending.event.event_id;
    const choice = { action: "continue", originalSubject: "数学", reviewed: first.pending } as const;
    expect((await h.data.recoverRound(eventId, choice)).status).toBe("pending");
    h.plugin.app.vault.read = () => Promise.resolve(source);
    expect((await h.data.recoverRound(eventId, { ...choice, reviewed: other.pending })).status).toBe("pending");
    expect(h.trace).toEqual(["pending"]);
    expect((await h.data.recoverRound(eventId, choice)).status).toBe("committed");
    expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
    expect(JSON.stringify(h.disk)).not.toContain("Question 1");
});

test.each(["unchanged", "edited", "two versions"])("a copied v2 receipt after inspection: %s", async state => {
    const h = await setup(1, "interrupt");
    await h.data.completeRound(h.input);
    await h.reload();
    const { pending } = await h.data.inspectRoundRecovery();
    const eventId = pending.event.event_id;
    const choice = { action: "continue", originalSubject: "数学", reviewed: clone(pending) } as const;
    if (state !== "unchanged") {
        h.plugin.app.vault.read = () => Promise.resolve(source.replace("Question 1", "Question 2"));
        if (state === "two versions") {
            await h.data.inspectRoundRecovery();
            h.plugin.app.vault.read = () => Promise.resolve(source);
        }
        expect((await h.data.recoverRound(eventId, choice)).status).toBe("pending");
        expect(h.trace).toEqual(["pending"]);
        h.plugin.app.vault.read = () => Promise.resolve(source);
    }
    // A fresh confirmation from an actual inspection is still available.
    const reviewed = state === "unchanged" ? choice.reviewed : (await h.data.inspectRoundRecovery()).pending;
    expect((await h.data.recoverRound(eventId, { ...choice, reviewed })).status).toBe("committed");
    expect(h.trace).toEqual(["pending", "schedule-数学", "event", "refresh"]);
});
