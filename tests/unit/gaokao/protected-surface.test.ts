import { TFile } from "obsidian";
import { paperSurface, questionImages, reportPaperResult } from "src/gaokao/practice-surface";
import { practiceText } from "src/gaokao/review-presentation";
import { webcrypto } from "node:crypto";

jest.mock("obsidian", () => ({
    TFile: class {}, finishRenderMath: jest.fn(),
    renderMath: (text: string) => Object.assign(document.createElement("span"), { textContent: text }),
}));
const source = (prompt: string) => "# LABEL\n## Source\n[[annotated.pdf]]\n## Prompt\n" + prompt +
    "\n## Cues\n- one\n- two\n- three\n## Detailed Solution\nANSWER_KEY";
function setup() {
    const handlers = new Map<string, () => void>();
    const hooks = () => ({
        on(k: string, fn: () => void) { handlers.set(k, fn); return k; },
        offref(k: string) { handlers.delete(k); },
    });
    const leaf = { view: { containerEl: document.body } };
    const app = { workspace: { ...hooks(), activeLeaf: leaf, iterateAllLeaves: (f: (l: unknown) => void) => f(leaf) },
        vault: hooks(), metadataCache: hooks() };
    const leave = jest.fn();
    return { handlers, app, leave, open: () => paperSurface(app as never, leaf as never, "R2", () => true, leave) };
}
beforeAll(() => {
    Object.assign(HTMLElement.prototype, {
        createDiv(cls: string) { return this.appendChild(Object.assign(document.createElement("div"), { className: cls })); },
        createEl(tag: string, opts: { text?: string; cls?: string }) {
            return this.appendChild(Object.assign(document.createElement(tag), { className: opts.cls ?? "", textContent: opts.text ?? "" }));
        },
        showModal() { this.setAttribute("open", ""); },
        close() { this.removeAttribute("open"); },
    });
    Object.defineProperty(globalThis,"crypto",{ configurable:true, value:webcrypto });
});
afterAll(() => {
    for (const key of ["createDiv","createEl","showModal","close"]) Reflect.deleteProperty(HTMLElement.prototype,key);
});
afterEach(() => document.body.replaceChildren());
test.each(["modify","rename","delete","create","changed","window-open","active-leaf-change"])("protected surface releases stale state on %s", key => {
    const s = setup(), host = s.open(), attempt = jest.fn(async (): Promise<void> => undefined), release = jest.fn();
    const action = host.show(practiceText(source("Solve $x+2=5$"),"LABEL","R2")!,attempt);
    host.onLeave(release);
    expect(document.querySelector("dialog")?.textContent).toContain("x+2=5");
    expect(document.querySelector("dialog")?.textContent).not.toMatch(/LABEL|ANSWER_KEY|annotated/);
    expect(document.querySelector("a")).toBeNull();
    expect(host.current()).toBe(true);
    s.handlers.get(key)!();
    expect(host.current()).toBe(false);
    expect(action.isConnected).toBe(false);
    action.click();
    expect(attempt).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
    host.close!();
    expect(s.handlers.size).toBe(0);
    expect(s.leave).toHaveBeenCalledTimes(1);
});
test("exit or timeout never records a round", () => {
    jest.useFakeTimers();
    try {
        const s=setup(),host=s.open();
        jest.advanceTimersByTime(15100);
        expect(host.current()).toBe(false);
        expect(()=>host.show("stale",jest.fn())).toThrow();
        host.close!();
        expect(s.leave).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
});
test.each(["待补", "无答案题面或现实作答任务", "答案：12", "**提示**：A", "如图", "![[答案.png]]", "![x](https://test)", "$\\href{x}{y}$"])("no unsafe projection %s", value=>{
    expect(practiceText(source(value),"LABEL","R2")).toBeNull();
});
test("no fallback to an original or an unverified image",async()=>{
    const path="资源/图片/数学/2026/12/"+"1".repeat(64)+".png";
    const file=Object.assign(new TFile(),{path});
    const app={vault:{getAbstractFileByPath:()=>file,readBinary:async()=>new ArrayBuffer(8)}};
    await expect(questionImages(app as never,"![["+path+"]]")).rejects.toThrow("题图已改变");
    await expect(questionImages(app as never,"![["+path.replace("数学","物理")+"]]")).rejects.toThrow("题图位置");
});

test("a durable write invalidates the action before its confirmed receipt arrives", () => {
    const s = setup(), host = s.open(), shell = document.querySelector("dialog")!;
    const action = host.show("Solve", jest.fn());
    s.handlers.get("modify")!();
    expect(action.isConnected).toBe(false);
    reportPaperResult(shell, { status: "blocked", issue: "no" });
    expect(shell.textContent).not.toContain("已记录");
    reportPaperResult(shell, { status: "pending", issue: "pending" });
    expect(shell.textContent).toContain("尚未确认");
    reportPaperResult(shell, { status: "committed", event: {} as never });
    expect(shell.textContent).toContain("本轮已记录");
    expect(shell.textContent).not.toMatch(/已暂停|记录表现/);
    host.close!();
    const fresh = s.open();
    reportPaperResult(shell, { status: "committed", event: {} as never });
    expect(document.querySelector("dialog")?.textContent).not.toContain("已记录");
    fresh.close!();
});

test("only a standalone screenshot transcription credit can be omitted", () => {
    const credit = "**课程原题（图一，按截图转写）**";
    expect(practiceText(source(credit + "\n\n计算 $x+1$。"), "LABEL", "R2")).toBe("计算 $x+1$。");
    for (const prompt of [credit, credit + "\n如图一，求面积。", credit + "\n答案：4", "图一，计算面积。"]) {
        expect(practiceText(source(prompt), "LABEL", "R2")).toBeNull();
    }
});
