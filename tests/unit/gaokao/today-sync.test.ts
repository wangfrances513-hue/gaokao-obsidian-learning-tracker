/* eslint-disable camelcase -- Synthetic GAOKAO fixtures exercise persisted fields. */
import { TFile } from "obsidian";

import { OsrCore } from "src/data/core";
import { DataManager } from "src/data/data-manager";
import { Deck } from "src/data/data-structures/deck/deck";
import { DEFAULT_SETTINGS } from "src/data/settings";
import { GaokaoTodayManager } from "src/gaokao/today-manager";
import SRPlugin from "src/main";
import { GaokaoTodayView } from "src/ui/obsidian-ui-components/item-views/gaokao-today-view";

jest.mock("obsidian", () => ({
    TFile: class {},
    TFolder: class {},
    Plugin: class {},
    ItemView: class {},
    MarkdownView: class {},
    Notice: jest.fn(),
    setIcon: jest.fn(),
    normalizePath: (p: string) => p,
}));
jest.mock("src/lang/helpers", () => ({ t: (key: string) => key }));
jest.mock("src/lang/locale-manager", () => ({ LocaleManagerInstance: {} }));
jest.mock("src/parser", () => ({ setDebugParser: jest.fn() }));
jest.mock("src/gaokao/image-evidence", () => ({}));
jest.mock("src/gaokao/workflow-manager", () => ({}));
jest.mock("src/command-manager", () => ({}));
jest.mock("src/ui/ui-manager", () => ({}));
jest.mock("src/scheduling/reminder-manager", () => ({}));
jest.mock("src/ui/obsidian-ui-components/item-views/review-queue-list-view", () => ({}));
jest.mock("src/ui/obsidian-ui-components/modals/review-deck-selection-modal", () => ({}));
jest.mock("src/ui/obsidian-ui-components/modals/gaokao-workflow-modal", () => ({}));
jest.mock("src/ui/obsidian-ui-components/item-views/gaokao-today-view.css", () => ({}));
jest.mock("src/ui/reading.css", () => ({}));

function element(): any {
    const el = document.createElement("div") as any;
    el.empty = () => el.replaceChildren();
    el.appendText = (text: string): void => {
        el.append(text);
    };
    el.addClass = (): void => undefined;
    el.setAttr = (key: string, value: string): void => el.setAttribute(key, value);
    el.onClickEvent = (): void => undefined;
    el.createEl = (_tag: string, options?: any) => {
        const child = element();
        child.textContent = options?.text ?? "";
        el.append(child);
        return child;
    };
    el.createDiv = (options?: any) => el.createEl("div", options);
    el.createSpan = (options?: any) => el.createEl("span", options);
    return el;
}
const flush = async () => {
    for (let n = 0; n < 30; n++) await Promise.resolve();
};
test("intake excludes a concurrent commit and snapshot, and releases on interruption", async () => {
    const refreshGaokaoToday = jest.fn();
    const data = { gaokao: { pendingRoundCommit: undefined as unknown } };
    const d: DataManager = Object.assign(Object.create(DataManager.prototype), {
        plugin: { refreshGaokaoToday }, pluginDataManager: { pluginData: data },
        gaokaoManager: { getEntities: (): never[] => [] },
    });
    const nested = jest.fn();
    await expect(d.withImageIntake(async () => {
        expect(d.todaySyncIssue).toMatch(/写入/);
        expect(() => d.getGaokaoEntities()).toThrow(/写入/);
        await expect(d.withImageIntake(nested)).rejects.toThrow(/恢复/);
        throw Error("interrupted");
    })).rejects.toThrow("interrupted");
    expect(refreshGaokaoToday).toHaveBeenCalledTimes(2);
    expect(d.todaySyncIssue).toBeUndefined();
    expect(d.getGaokaoEntities()).toEqual([]);
    data.gaokao.pendingRoundCommit = {};
    await expect(d.withImageIntake(nested)).rejects.toThrow(/恢复/);
    expect(nested).not.toHaveBeenCalled();
});

function harness() {
    const file = Object.assign(new TFile(), { path: "synthetic.md", basename: "Synthetic" });
    const metadata = {
        text: "Synthetic",
        tags: ["#review"],
        frontmatter: {
            gaokao_id: "synthetic",
            "sr-due": "2000-01-01",
            "sr-interval": 2,
            "sr-ease": 250,
        } as Record<string, unknown>,
    };
    const plugin = Object.create(SRPlugin.prototype);
    const data = {
        settings: { ...DEFAULT_SETTINGS, tagsToReview: ["#review"] },
        gaokao: { learningEvents: [] as unknown[] },
    };
    const manager: DataManager = Object.assign(Object.create(DataManager.prototype), {
        plugin,
        _syncLock: false,
        vaultSyncFailed: false,
        settingsManager: { settings: data.settings },
        pluginDataManager: { pluginData: data },
        rebuildGaokaoIndex: jest.fn(),
        gaokaoManager: {
            getRoundState: (): unknown => ({ ok: true, state: { round: "R1", cycleRef: null } }),
        },
        getGaokaoEntities: () => [
            {
                path: file.path,
                entity: { gaokao_id: "synthetic", subject: "数学", entity_type: "knowledge_point" },
            },
        ],
        getGaokaoEventHistory: (): unknown[] => [],
        getGaokaoInspections: (): unknown[] => [],
        createSRNoteTFile: () => ({ readPersistentMetadata: async () => metadata }),
    });
    Object.assign(plugin, {
        app: { vault: { getMarkdownFiles: () => [file], getAbstractFileByPath: () => file } },
        _dataManager: manager,
        _uiManager: {
            updateStatusBar: async (): Promise<void> => undefined,
            sidebarManager: { redraw: (): void => undefined },
        },
        registerView: (): void => undefined,
    });
    const today = new GaokaoTodayManager(plugin);
    const view = Object.assign(Object.create(GaokaoTodayView.prototype), {
        todayManager: today,
        renderGeneration: 0,
        contentEl: element(),
    });
    Object.assign(today, { view });
    Object.assign(plugin, { _gaokaoTodayManager: today });
    // Real finalizeLoad, real plugin callback, real snapshot/planner and real view.
    const core = Object.assign(Object.create(OsrCore.prototype), {
        osrNoteGraph: null,
        fullDeckTree: new Deck("root", null),
        _questionPostponementList: { includes: () => false },
        calculateDerivedInfo: (): void => undefined,
        _dueDateFlashcardHistogram: { calculateFromDeckTree: (): void => undefined },
        dataChangedHandler: () => plugin.onOsrVaultDataChanged(),
        loadInitialStateOfCore: (): void => undefined,
        processFile: jest.fn(async (): Promise<void> => undefined),
    });
    manager.osrCore = core;
    return { plugin, manager, core, today, view, metadata };
}

test("real load/finalize/callback chain clears transient UI after unlock without manual refresh", async () => {
    const h = harness();
    let release!: () => void;
    h.core.processFile.mockImplementation(
        () =>
            new Promise<void>((resolve) => {
                release = resolve;
            }),
    );
    const sync = h.manager.loadVault();
    await flush();
    expect(h.view.contentEl.textContent).toContain("正在同步");
    expect(h.view.contentEl.textContent).not.toContain("安全排除");
    release();
    await sync;
    await flush();
    expect(h.manager.syncLock).toBe(false);
    expect(h.view.contentEl.textContent).not.toContain("正在同步");
    expect(h.view.contentEl.textContent).toContain("Synthetic");
    expect((await h.today.createSnapshot()).plan.protectedReviews).toHaveLength(1);
});

test("future schedule stays out of due tasks and exclusions; incomplete schedule remains protected", async () => {
    const h = harness();
    h.metadata.frontmatter["sr-due"] = "2099-01-01";
    await h.manager.loadVault();
    expect((await h.today.createSnapshot()).plan).toMatchObject({
        protectedReviews: [],
        discretionaryWork: [],
        unavailableScheduleCount: 0,
    });
    delete h.metadata.frontmatter["sr-ease"];
    expect((await h.today.createSnapshot()).plan.unavailableScheduleCount).toBe(1);
    h.metadata.frontmatter["sr-ease"] = 250;
    h.metadata.frontmatter.gaokao_id = "wrong";
    expect((await h.today.createSnapshot()).plan.unavailableScheduleCount).toBe(1);
});

test.each(["process", "finalize"])(
    "%s failure remains explicit after unlock and manual redraw until successful retry",
    async (stage) => {
        const h = harness();
        const target = stage === "process" ? h.core : h.core._dueDateFlashcardHistogram;
        const key = stage === "process" ? "processFile" : "calculateFromDeckTree";
        const original = target[key];
        target[key] = () => {
            throw new Error("synthetic failure");
        };
        await expect(h.manager.loadVault()).rejects.toThrow("synthetic failure");
        h.view.redraw();
        await flush();
        expect(h.manager.syncLock).toBe(false);
        expect(h.view.contentEl.textContent).toContain("同步失败");
        expect(h.view.contentEl.textContent).not.toContain("到期复习");
        target[key] = original;
        await h.manager.loadVault();
        await flush();
        expect(h.view.contentEl.textContent).not.toContain("同步失败");
    },
);

test("an older async snapshot cannot replace the completed-sync render or its failure state", async () => {
    const h = harness();
    const snapshot = await h.today.createSnapshot();
    let release!: (value: typeof snapshot) => void;
    const spy = jest.spyOn(h.today, "createSnapshot").mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                release = resolve;
            }),
    );
    h.view.redraw();
    await h.manager.loadVault();
    await flush();
    const current = h.view.contentEl.textContent;
    release({ ...snapshot, syncIssue: "stale snapshot" });
    await flush();
    expect(h.view.contentEl.textContent).toBe(current);
    spy.mockRestore();
});

test("identity/tag diagnostics and pending commit protection survive a successful sync", async () => {
    const h = harness();
    Object.assign(h.manager.data.gaokao, {
        pendingRoundCommit: { event: { entity_id: "synthetic" } },
    });
    await h.manager.loadVault();
    expect((await h.today.createSnapshot()).pendingIssue).toContain("未确认提交");
    h.metadata.tags = [];
    expect((await h.today.createSnapshot()).plan.unavailableScheduleCount).toBe(1);
    Object.assign(h.manager, { getGaokaoInspections: () => [{ status: "duplicate" }] });
    expect((await h.today.createSnapshot()).invalidOrDuplicateCount).toBe(1);
});

test("older successful reads and older rejections cannot overwrite the latest sync failure", async () => {
    for (const rejectOld of [false, true]) {
        const h = harness();
        const old = await h.today.createSnapshot();
        let finish!: () => void;
        jest.spyOn(h.today, "createSnapshot").mockImplementationOnce(
            () =>
                new Promise((resolve, reject) => {
                    finish = () => (rejectOld ? reject(new Error("old read")) : resolve(old));
                }),
        );
        h.view.redraw();
        h.core.processFile.mockRejectedValueOnce(new Error("sync failed"));
        await expect(h.manager.loadVault()).rejects.toThrow("sync failed");
        await flush();
        finish();
        await flush();
        expect(h.view.contentEl.textContent).toContain("同步失败");
        expect(h.view.contentEl.textContent).not.toContain("到期复习");
    }
});

test("a partial plan never claims the due queue is empty", async () => {
    const h = harness();
    delete h.metadata.frontmatter["sr-ease"];
    h.view.redraw();
    await flush();
    const visible = h.view.contentEl.textContent;
    expect(visible).toContain("调度状态不可用");
    expect(visible).not.toContain("今天没有到期复习");
    expect(visible).not.toContain("今天没有可执行");
});
test("a pending receipt offers recovery without an ordinary start", async () => {
    const h = harness();
    Object.assign(h.manager.data.gaokao, {
        pendingRoundCommit: { event: { entity_id: "synthetic" } },
    });
    h.view.redraw();
    await flush();
    const visible = h.view.contentEl.textContent;
    expect(visible).toContain("核对未确认提交");
    expect(visible).not.toContain("立即开始");
});
test("an obsolete entry cannot stay visible while the next scan is waiting", async () => {
    const h = harness();
    h.view.redraw();
    await flush();
    expect(h.view.contentEl.textContent).toContain("Synthetic");
    const old = await h.today.createSnapshot();
    let release!: (a: typeof old) => void;
    jest.spyOn(h.today, "createSnapshot").mockImplementationOnce(
        () =>
            new Promise((r) => {
                release = r;
            }),
    );
    h.view.redraw();
    const pending = h.view.contentEl.textContent;
    release(old);
    await flush();
    expect(pending).not.toContain("Synthetic");
});
test("opening a new Today leaf with onOpen reads persistent metadata once; reopening refreshes once", async () => {
    const h = harness();
    const scan = jest.spyOn(h.today, "createSnapshot");
    let isNew = true;
    const leaf = {
        view: null as GaokaoTodayView | null,
        setViewState: async (): Promise<void> => {
            if (isNew) {
                leaf.view = h.view;
                await h.view.onOpen();
            }
            isNew = false;
        },
    };
    Object.assign((h.today as any).plugin.app, {
        workspace: {
            getLeavesOfType: () => (isNew ? [] : [leaf]),
            getLeaf: () => leaf,
            revealLeaf: async (): Promise<void> => undefined,
        },
    });
    await h.today.openToday();
    await flush();
    expect(scan).toHaveBeenCalledTimes(1);
    await h.today.openToday();
    await flush();
    expect(scan).toHaveBeenCalledTimes(2);
});
test("a genuinely empty snapshot keeps the ordinary empty state", async () => {
    const h = harness();
    h.metadata.frontmatter["sr-due"] = "2099-01-01";
    h.view.redraw();
    await flush();
    expect(h.view.contentEl.textContent).toContain("今天没有到期复习");
    expect(h.view.contentEl.textContent).not.toContain("待核对");
});
test.each(["R2", "R3"] as const)(
    "conceal the note title in the list and aria for %s",
    async (round) => {
        const h = harness();
        const snapshot = await h.today.createSnapshot();
        Object.assign(snapshot.plan.protectedReviews[0], { round, action: "独立作答" });
        jest.spyOn(h.today, "createSnapshot").mockResolvedValueOnce(snapshot);
        h.view.redraw();
        await flush();
        expect(h.view.contentEl.textContent).toContain(round);
        expect(h.view.contentEl.textContent).not.toContain("Synthetic");
        expect(
            h.view.contentEl.querySelector("[aria-label]")?.getAttribute("aria-label"),
        ).toContain(round);
        expect(
            h.view.contentEl.querySelector("[aria-label]")?.getAttribute("aria-label"),
        ).not.toContain("Synthetic");
    },
);

test("a disabled row cannot advertise immediate start", async () => {
    const h = harness();
    const snapshot = await h.today.createSnapshot();
    Object.assign(snapshot.plan.protectedReviews[0], { flowIssue: "待核对", action: "待核对" });
    jest.spyOn(h.today, "createSnapshot").mockResolvedValueOnce(snapshot);
    h.view.redraw();
    await flush();
    expect(h.view.contentEl.textContent).toContain("待核对");
    expect(h.view.contentEl.textContent).not.toContain("立即开始");
});
test("a partial plan retains valid due rows and distinguishes the unverified remainder", async () => {
    const h = harness();
    const snapshot = await h.today.createSnapshot();
    snapshot.invalidOrDuplicateCount = 1;
    jest.spyOn(h.today, "createSnapshot").mockResolvedValueOnce(snapshot);
    h.view.redraw();
    await flush();
    expect(h.view.contentEl.textContent).toContain("Synthetic");
    expect(h.view.contentEl.textContent).toContain("已核实到期");
    expect(h.view.contentEl.textContent).not.toContain("全部保留");
});

test.each(["pending", "sync", "changed", "blocked", "valid"])(
    "recheck the clicked row against current state: %s",
    async (scenario) => {
        const h = harness();
        const item = (await h.today.createSnapshot()).plan.protectedReviews[0];
        const open = jest.fn();
        Object.assign(h.manager, {
            openRoundEntry: open,
            resolveGaokaoEntity: () => ({path: item.path, entity: {subject: item.subject}}),
        });
        if (scenario === "pending") {
            Object.assign(h.manager.data.gaokao, {pendingRoundCommit: {event: {entity_id: "recovery"}}});
        }
        if (scenario === "sync") Object.assign(h.manager, {_syncLock: true});
        if (scenario === "changed") item.cycleRef = "old";
        if (scenario === "blocked") item.flowIssue = "unconfirmed";
        await h.today.openEntity(item);
        if (scenario === "valid") expect(open).toHaveBeenCalledWith(item.entityId);
        else if (scenario === "pending") expect(open).toHaveBeenCalledWith("recovery");
        else expect(open).not.toHaveBeenCalled();
    },
);

test("a sync starting during the last metadata read cannot publish the previous due row", async () => {
    const h = harness();
    Object.assign(h.manager, {
        createSRNoteTFile: () => ({
            readPersistentMetadata: async () => {
                Object.assign(h.manager, { _syncLock: true });
                return h.metadata;
            },
        }),
    });
    h.view.redraw();
    await flush();
    expect(h.view.contentEl.textContent).toContain("正在同步");
    expect(h.view.contentEl.textContent).not.toContain("Synthetic");
    expect(h.view.contentEl.textContent).not.toContain("今天没有到期复习");
});

test("a stalled scan has no stale action and cannot publish after timeout", async () => {
    jest.useFakeTimers();
    try {
        const h = harness();
        let done!: () => void;
        const wait = new Promise<void>(resolve => { done = resolve; });
        const original = h.today.createSnapshot.bind(h.today);
        jest.spyOn(h.today,"createSnapshot").mockImplementation(async () => { await wait; return original(); });
        h.view.redraw();
        expect(h.view.contentEl.textContent).toContain("正在核对");
        jest.advanceTimersByTime(7100);
        done();
        await flush();
        expect(h.view.contentEl.textContent).toContain("超时");
        expect(h.view.contentEl.textContent).not.toContain("Synthetic");
    } finally { jest.useRealTimers(); }
});
test("two overlapping open commands coalesce only during opening", async () => {
    const h = harness();
    const read = jest.spyOn(h.today,"createSnapshot");
    const leaf = { view: h.view, setViewState: jest.fn(async (): Promise<void> => undefined) };
    Object.assign(h.plugin.app,{workspace:{getLeavesOfType:()=>[leaf],revealLeaf:async (): Promise<void> => undefined}});
    await Promise.all([h.today.openToday(),h.today.openToday()]);
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    await h.today.openToday(); await flush();
    expect(read).toHaveBeenCalledTimes(2);
});

test.each(["stale","cold","ready","duplicate","changed","removed","omitted","unexpected","wrongId"])("registry and file invalidation %s", async mode=>{
    const h=harness(),d=h.manager, file=h.plugin.app.vault.getMarkdownFiles()[0];
    const hooks=new Map<string,()=>void>();
    const on=(key:string,fn:()=>void)=>{ hooks.set(key,fn); return key; };
    const offref=(key:string)=>hooks.delete(key);
    Object.assign(h.plugin.app.vault,{on,offref});
    h.plugin.app.metadataCache={on,offref,getFileCache:()=>mode==="cold"?null:{frontmatter:h.metadata.frontmatter}};
    if(mode!=="stale")Object.assign(d,{getGaokaoInspections:()=>[{path:file.path,
        status:mode==="unexpected"?"invalid":"valid",
        entity:{gaokao_id:mode==="wrongId"?"other":"synthetic"}}]});
    if(mode==="omitted")Object.assign(d,{getGaokaoEntities:():never[]=>[]});
    if(mode==="duplicate")Object.assign(d,{getGaokaoEntities:()=>Array(2).fill({path:file.path,entity:{gaokao_id:"synthetic"}})});
    if(mode==="removed")h.plugin.app.vault.getAbstractFileByPath=(): null =>null;
    const run=h.today.createSnapshot();
    if(mode==="changed")hooks.get("changed")!();
    if(mode==="ready")expect((await run).plan.protectedReviews).toHaveLength(1);
    else if(mode==="removed")expect((await run).plan.unavailableScheduleCount).toBe(1);
    else await expect(run).rejects.toMatchObject({reason:"stale"});
    expect(hooks.size).toBe(0);
});
test.each(["missing","identity","path","pending","sync","unreadable","protected","ordinary"])("row revalidation %s", async mode=>{
    const h=harness(),m=h.manager;
    const item=(await h.today.createSnapshot()).plan.protectedReviews[0];
    const enter=jest.fn(async ():Promise<void>=>undefined);
    const recover=jest.spyOn(h.today,"openRecovery").mockResolvedValue(undefined);
    Object.assign(m,{openRoundEntry:enter,resolveGaokaoEntity:()=>mode==="missing"?null:{
        path:mode==="path"?"other":item.path,entity:{subject:item.subject}}});
    if(mode==="identity")item.cycleRef="other";
    if(mode==="pending")Object.assign(m.data.gaokao,{pendingRoundCommit:{}});
    if(mode==="sync")Object.assign(m,{_syncLock:true});
    if(mode==="unreadable")h.plugin.app.vault.getAbstractFileByPath=(): null =>null;
    if(mode==="protected"){
        item.round="R2";
        Object.assign(m.gaokaoManager,{getRoundState:(): unknown =>({ok:true,state:{round:"R2",cycleRef:null}})});
        await expect(h.today.openEntity(item,{} as never)).rejects.toThrow();
    } else await h.today.openEntity(item);
    expect(enter).toHaveBeenCalledTimes(mode==="ordinary"?1:0);
    expect(recover).toHaveBeenCalledTimes(mode==="pending"?1:0);
});
