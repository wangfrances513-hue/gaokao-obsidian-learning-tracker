import {
    Component,
    ItemView,
    MarkdownRenderer,
    MarkdownView,
    Notice,
    Plugin,
    TFile,
    WorkspaceLeaf,
    parseYaml,
} from "obsidian";
import type { DataManager } from "../data/data-manager";
import { GAOKAO_SUBJECTS } from "../gaokao/schema";
import { classify, readerRefs, labels, header, Link } from "./structure";
import { openPage, sourceLeaf } from "./source-page";
import "./reading.css";

const type = "gk-reader",
    policy: string = "context";
type Host = Plugin & { dataManager: DataManager };
type Position = {
    path: string;
    hash: string;
    section?: string;
    mark?: string;
    y: number;
    q?: string;
    n?: number;
    dirty?: boolean;
    deps: Set<string>;
};
function button(p: HTMLElement, text: string, fn: () => unknown, cls = "") {
    const el = p.createEl("button", { text, cls });
    el.type = "button";
    el.onclick = () => {
        void fn();
    };
    return el;
}
function blocked() {
    return !!document.querySelector("dialog[open],.modal-container");
}
async function digest(s: string | ArrayBuffer) {
    return Array.from(
        new Uint8Array(
            await crypto.subtle.digest(
                "SHA-256",
                typeof s === "string" ? new TextEncoder().encode(s) : s,
            ),
        ),
        (n) => n.toString(16).padStart(2, "0"),
    ).join("");
}
function exact(app: Plugin["app"], link: Link) {
    const { path, mark } = link,
        f = path && app.vault.getAbstractFileByPath(path);
    if (
        !(f instanceof TFile) ||
        f.path !== path ||
        !/^(md|pdf|png|jpe?g|webp|gif)$/i.test(f.extension)
    )
        return;
    if (
        mark &&
        !(f.extension === "pdf" && /^page=[1-9]\d*$/.test(mark)) &&
        !(
            f.extension === "md" &&
            app.metadataCache.getFileCache(f)?.headings?.filter((h) => h.heading === mark)
                .length === 1
        )
    )
        return;
    return f;
}
// Verify the live function bodies separately from the release's four methods.
export function readerCode() {
    return (
        [reading, Reader, classify, header, readerRefs, exact, digest, blocked, button, openPage, sourceLeaf]
            .map((f) => Function.prototype.toString.call(f))
            .join("\n") +
        "\n" +
        policy +
        "\n" +
        JSON.stringify(labels) +
        "\n" +
        Object.getOwnPropertyNames(Reader.prototype)
            .filter((k) => k !== "constructor")
            .map((k) => Function.prototype.toString.call((Reader.prototype as any)[k]))
            .join("\n")
    );
}
export function reading(plugin: Host) {
    const { workspace: w, vault: v, metadataCache: mc } = plugin.app;
    let action: HTMLElement,
        owner: MarkdownView,
        opening = false,
        epoch = 0;
    function reset() {
        action?.remove();
        action = null;
        owner = null;
    }
    const each = (fn: (r: Reader) => void) => {
        for (const l of w.getLeavesOfType(type)) if (l.view instanceof Reader) fn(l.view);
    };
    const activate = () => {
        const view = w.getActiveViewOfType(MarkdownView);
        if (w.activeLeaf?.view.getViewType() === "gaokao-today-view") {
            epoch++;
            each((r) => r.clear());
        }
        if (
            !view?.file ||
            blocked() ||
            !GAOKAO_SUBJECTS.some((s) => view.file.path.startsWith(s + "/"))
        ) {
            reset();
            return;
        }
        if (owner === view && action?.isConnected) return;
        reset();
        owner = view;
        action = view.addAction("book-open-text", "阅读当前笔记", async () => {
            if (opening || blocked() || w.activeLeaf?.view !== view || !view.file) return;
            const path = view.file.path,
                start = epoch;
            opening = true;
            try {
                const previous = policy === "manual" ? null : w.getLeavesOfType(type)[0],
                    l = previous || w.getLeaf("tab");
                if (previous) {
                    await w.revealLeaf(l);
                    if (
                        start === epoch &&
                        !blocked() &&
                        (w.activeLeaf?.view === view || w.activeLeaf === l)
                    )
                        w.setActiveLeaf(l, { focus: true });
                } else await l.setViewState({ type, active: true });
                if (start === epoch && l.view instanceof Reader && !blocked() && w.activeLeaf === l)
                    await l.view.show(path);
            } finally {
                opening = false;
            }
        });
        action.addClass("gk-open");
        action.setAttribute("tabindex", "0");
        action.appendText("阅读");
        action.onkeydown = (e) => {
            if (["Enter", " "].includes(e.key)) {
                e.preventDefault();
                action?.click();
            }
        };
    };
    plugin.registerView(type, (l) => new Reader(l, plugin));
    plugin.registerEvent(w.on("active-leaf-change", activate));
    plugin.registerEvent(w.on("file-open", activate));
    plugin.registerEvent(w.on("layout-change", activate));
    plugin.registerEvent(v.on("modify", (f) => each((r) => r.changed(f.path))));
    plugin.registerEvent(v.on("create", (f) => each((r) => r.changed(f.path))));
    plugin.registerEvent(v.on("delete", (f) => each((r) => r.changed(f.path))));
    plugin.registerEvent(
        v.on("rename", (f, old) =>
            each((r) => {
                r.changed(old);
                r.changed(f.path);
            }),
        ),
    );
    plugin.registerEvent(
        mc.on("changed", (f, _, c) => each((r) => r.identity(f.path, c.frontmatter?.gaokao_id))),
    );
    plugin.register(() => {
        epoch++;
        reset();
        each((r) => r.clear());
        w.detachLeavesOfType(type);
    });
    activate();
}

class Reader extends ItemView {
    private generation = 0;
    private page: AbortController;
    private child: Component;
    private part: Component;
    private current: Position;
    private past: Position[] = [];
    private ahead: Position[] = [];
    private entity = "";
    private watch = new Set<string>();
    private related = new Set<string>();
    constructor(
        leaf: WorkspaceLeaf,
        private host: Host,
    ) {
        super(leaf);
    }
    getViewType() {
        return type;
    }
    getDisplayText() {
        return "专注阅读";
    }
    getIcon() {
        return "book-open-text";
    }
    getState() {
        return {};
    }
    async setState() {
        this.clear();
    }
    async onClose() {
        this.clear();
    }
    private discard() {
        this.generation++;
        this.page?.abort();
        this.page = null;
        this.child?.unload();
        this.child = null;
        this.part = null;
        this.entity = "";
        this.watch = new Set();
        this.related = new Set();
        this.current = null;
        this.contentEl.empty();
    }
    clear() {
        this.discard();
        this.past = [];
        this.ahead = [];
        this.contentEl.createEl("p", { text: "阅读已结束。请从当前笔记重新打开。", cls: "gk-end" });
    }
    private native(path: string) {
        const w = this.app.workspace,
            f = this.app.vault.getAbstractFileByPath(path);
        if (!(f instanceof TFile) || blocked()) return;
        const l = w
            .getLeavesOfType("markdown")
            .find((l) => l.view instanceof MarkdownView && l.view.file === f);
        if (l) {
            w.setActiveLeaf(l, { focus: true });
            return w.revealLeaf(l);
        }
        return w.getLeaf("tab").openFile(f);
    }
    private withdraw(path: string, reason: string) {
        this.discard();
        const q = this.contentEl.createDiv("gk-end");
        q.setAttribute("role", "status");
        q.createEl("p", { text: reason });
        if (this.app.vault.getAbstractFileByPath(path) instanceof TFile) {
            button(q, "原笔记", () => this.native(path));
            button(q, "重新核对", () => this.show(path));
        }
        if (this.past.length) button(q, "返回", () => this.step(this.past, this.ahead));
    }
    private loading = "";
    changed(path: string) {
        for (const p of [...this.past, ...this.ahead]) if (p.deps.has(path)) p.dirty = true;
        if (this.watch.has(path))
            this.withdraw(this.loading, "笔记或关联文件已变化。旧内容已撤下，请重新核对。");
    }
    identity(path: string, id: unknown) {
        if (
            this.entity &&
            ((id === this.entity && path !== this.loading) ||
                (path === this.loading && id !== this.entity) ||
                !this.unique(this.entity, this.loading))
        )
            this.withdraw(this.loading, "身份已变化或重复，请在原笔记核对。");
        else if (
            typeof id === "string" &&
            this.related.has(id) &&
            (this.host.dataManager.getGaokaoIdPaths(id).length > 1 || !this.watch.has(path))
        )
            this.withdraw(this.loading, "关联身份冲突，请在原笔记核对。");
    }
    private unique(id: string, path: string) {
        const d = this.host.dataManager,
            res = d.resolveGaokaoEntity(id);
        return res?.path === path && d.getGaokaoIdPaths(id).length === 1;
    }
    private save(list: Position[]) {
        if (!this.current) return;
        this.current.y = this.contentEl.querySelector(".gk-scroll")?.scrollTop || 0;
        list.push(this.current);
        if (list.length > 12) list.shift();
    }
    private step(from: Position[], to: Position[]) {
        const pos = from.pop();
        if (!pos || blocked()) return;
        this.save(to);
        return this.show(pos.path, pos);
    }
    async show(path: string, returnTo?: Position) {
        if (blocked()) return;
        if (!returnTo && this.current?.path === path) return;
        if (!returnTo) {
            this.save(this.past);
            this.ahead = [];
        }
        this.discard();
        this.loading = path;
        this.watch.add(path);
        const mine = this.generation,
            w = this.app.workspace,
            v = this.app.vault;
        const live = () => this.generation === mine && this.contentEl.isConnected && !blocked();
        const file = v.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || file.extension !== "md")
            return this.withdraw(path, "未找到原路径。请重新定位。");
        try {
            const text = (await v.read(file)).replace(/\r\n/g, "\n");
            if (!live()) return;
            const rawYaml = header(text),
                fm = rawYaml ? parseYaml(rawYaml) : undefined;
            const model = classify(
                path,
                text,
                fm,
                (id) => this.unique(id, path),
                (p) => v.getAbstractFileByPath(p) instanceof TFile,
            );
            const { blocks, kind, links } = model;
            if (kind === "native" || kind === "unsupported") {
                this.withdraw(path, "此页保留原生阅读。结构、身份或材料未满足专注阅读条件。");
                await this.native(path);
                return;
            }
            this.entity = model.id;
            if (this.entity) {
                const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
                if (
                    cached?.gaokao_id !== this.entity ||
                    cached?.entity_type !== fm.entity_type ||
                    cached?.subject !== fm.subject
                )
                    return this.withdraw(path, "索引尚未与原文一致，请稍后重试。");
                for (const id of fm.knowledge_ids || []) {
                    this.related.add(id);
                    const f = this.host.dataManager.resolveGaokaoEntity(id);
                    if (f) this.watch.add(f.path);
                }
            }
            for (const l of links) if (l.path) this.watch.add(l.path);
            for (const l of links.filter((l) => l.embed && this.entity)) {
                const f = exact(this.app, l);
                if (!f || this.app.metadataCache.getFirstLinkpathDest(l.path, path) !== f)
                    return this.withdraw(path, "原图或原件无法唯一核对。");
                if (
                    model.capture &&
                    (!f.basename.match(/^[a-f0-9]{64}$/) ||
                        (await digest(await v.readBinary(f))) !== f.basename)
                ) {
                    if (live()) this.withdraw(path, "图片内容与原件记录不一致。");
                    return;
                }
                if (!live()) return;
            }
            const sum = await digest(text);
            if (!live()) return;
            const restore = returnTo && !returnTo.dirty && returnTo.hash === sum;
            const pos = (this.current = restore
                ? returnTo
                : ({ path, hash: sum, y: 0, deps: this.watch } as Position));
            pos.deps = this.watch;
            this.child = new Component();
            this.child.load();
            const origin = file.path;
            const clr = () => new Notice("目标或位置未唯一核实，请查原笔记。");
            const open = async (to: string, split = false) => {
                if (!live()) return;
                const ref = links.find((x) => x.to === to),
                    dest = ref && exact(this.app, ref);
                if (!dest) return clr();
                if (
                    dest.extension === "md" &&
                    !ref.mark &&
                    !split &&
                    policy !== "reuse" &&
                    GAOKAO_SUBJECTS.some((s) => dest.path.startsWith(s + "/"))
                )
                    return this.show(dest.path);
                if (dest.extension === "md" && !ref.mark && !split) return this.native(dest.path);
                if (dest.extension === "pdf" && w.activeLeaf !== this.leaf) return;
                const wide = split && this.contentEl.clientWidth >= 960;
                if (split && !wide) new Notice("窗口较窄，已用新标签打开，关闭即可返回。");
                const leaf = wide
                    ? w.getLeaf("split", "vertical")
                    : dest.extension === "pdf"
                      ? sourceLeaf(w, this.leaf)
                      : w.getLeaf("tab");
                if (!leaf) return;
                if (dest.extension === "pdf" && w.activeLeaf !== leaf)
                    w.setActiveLeaf(leaf, { focus: true });
                if (dest.extension === "pdf" && ref.mark) {
                    this.page?.abort();
                    const task = (this.page = new AbortController());
                    try {
                        await openPage(this.app, leaf, dest, ref.mark, live, task);
                    } catch {
                        if (live() && w.activeLeaf === leaf) clr();
                    } finally {
                        if (this.page === task) this.page = null;
                    }
                    return;
                }
                await leaf.openFile(dest, {
                    active: dest.extension !== "pdf",
                    eState: ref.mark ? { subpath: "#" + ref.mark } : undefined,
                });
            };
            const scroll = this.contentEl.createDiv("gk-scroll"),
                box = scroll.createDiv("gk-page");
            const top = box.createDiv("gk-top"),
                meta = top.createDiv("gk-meta"),
                tools = top.createDiv("gk-tools");
            meta.setText(
                model.subject +
                    "  /  " +
                    (
                        {
                            question: "题目",
                            knowledge: "知识与方法",
                            course: "课程与资料",
                            dense: "表格索引",
                        } as Record<string, string>
                    )[kind],
            );
            if (this.past.length) button(tools, "返回", () => this.step(this.past, this.ahead));
            if (this.ahead.length) button(tools, "前进", () => this.step(this.ahead, this.past));
            const props = box.createDiv("gk-props");
            props.hidden = true;
            button(tools, "属性", () => (props.hidden = !props.hidden));
            props.createEl("pre", { text: path + "\n" + (rawYaml || "本页没有 YAML 属性") });
            button(tools, "原笔记", () => this.native(path));
            box.createEl("h1", { text: model.title.replace(/^00-/, "") });
            if (returnTo && !restore)
                box.createEl("p", { text: "版本或依赖已变，已从开头重新核对。", cls: "gk-warn" });
            const body = box.createDiv("gk-body");
            const line = (s: string) => body.createEl("p", { text: s, cls: "gk-note" });
            const bar = (where = body) => where.createDiv("gk-bar");
            const render = async (el: HTMLElement, raw: string, comp = this.child) => {
                el.addClasses(["markdown-rendered", "gk-text"]);
                el.addEventListener(
                    "click",
                    (e) => {
                        const a = (e.target as Element).closest("a,img");
                        if (!a) return;
                        e.preventDefault();
                        e.stopImmediatePropagation();
                        if (a.tagName === "IMG") {
                            a.classList.toggle("gk-large");
                            return;
                        }
                        const to = a.getAttribute("data-href");
                        if (to) void open(to);
                        else clr();
                    },
                    true,
                );
                el.addEventListener(
                    "auxclick",
                    (e) => {
                        e.stopPropagation();
                        e.preventDefault();
                    },
                    true,
                );
                await MarkdownRenderer.render(this.app, raw, el, origin, comp);
                if (!live() || !el.isConnected) return;
                el.querySelectorAll("img").forEach((img, i) => {
                    img.tabIndex = 0;
                    img.setAttribute("role", "button");
                    img.setAttribute("aria-label", "放大或还原第 " + (i + 1) + " 张图");
                    img.onkeydown = (e) => {
                        if (["Enter", " "].includes(e.key)) {
                            e.preventDefault();
                            img.click();
                        }
                    };
                });
                el.querySelectorAll("table").forEach((t) => {
                    const wrap = document.createElement("div");
                    wrap.className = "gk-table";
                    wrap.tabIndex = 0;
                    t.before(wrap);
                    wrap.appendChild(t);
                });
            };
            const page = (at: HTMLElement, to: string, label: string) => {
                const a = button(at, label, () => open(to), "gk-pdf");
                a.title = to;
                a.dataset.dest = to;
                return a;
            };
            if (!model.id) {
                const dense = kind === "dense";
                const intro = text
                    .split(/\n/)
                    .slice(1)
                    .find(
                        (s) =>
                            s.trim() &&
                            !s.includes("[[") &&
                            !s.startsWith("#") &&
                            !s.startsWith("|"),
                    );
                if (intro && intro.length < 310) line(intro);
                type Row = {
                    group: string;
                    code: string;
                    context: string;
                    ref: Link;
                    other?: Link;
                    additional?: Link[];
                    raw: string;
                };
                let section = "",
                    chapter = "";
                const rows: Row[] = [];
                for (const raw of text.split("\n")) {
                    if (/^##+ /.test(raw)) {
                        section = raw.replace(/^#+ /, "");
                        chapter = "";
                    }
                    if (/^第[一二三四五六七八九十百\d]+章[^[]*[:：]$/.test(raw))
                        chapter = raw.slice(0, -1);
                    const list = readerRefs(raw);
                    if (!list.length) continue;
                    const code = raw.startsWith("|") ? raw.split("|")[1].trim() : "";
                    const context =
                        raw
                            .split("[[")[0]
                            .replace(/^[\s\-*>!|]+/, "")
                            .replace(/[|*\\]/g, " ")
                            .trim() ||
                        raw
                            .split("]]")
                            .pop()
                            ?.match(/电子\s*\d+页/)?.[0] ||
                        "";
                    const pdf = list.find((x) => x.to.includes(".pdf#page="));
                    const group = chapter || section || "原文";
                    if (dense && code && pdf) {
                        const other = list.find((x) => x.path.endsWith(".md"));
                        rows.push({
                            group,
                            code,
                            context,
                            ref: pdf,
                            other,
                            raw,
                            additional: list.filter(
                                (x) => x !== pdf && x.to.includes(".pdf#page="),
                            ),
                        });
                        for (const x of list.filter(
                            (x) => x !== pdf && x !== other && !x.to.includes(".pdf#page="),
                        ))
                            rows.push({ group, code, context, ref: x, raw });
                    } else for (const ref of list) rows.push({ group, code, context, ref, raw });
                }
                // All rows stay searchable, including repeated occurrences and unresolved targets.
                const available = (x: Link) => !!exact(this.app, x);
                const usable = rows.filter(
                    (r) => available(r.ref) || (r.other && available(r.other)),
                );
                const sorted = usable
                    .filter((r) => r.ref.path.endsWith(".md"))
                    .concat(usable.filter((r) => !r.ref.path.endsWith(".md")));
                const sourceRows = dense
                    ? rows.filter((r) => r.code && r.ref.to.includes(".pdf#page="))
                    : rows;
                const count = line("");
                const search = body.createEl("input", {
                    type: "search",
                    cls: "gk-find",
                    placeholder: dense ? "讲次、原编号或模型名" : "查章节、题号、标题或文件路径",
                });
                search.setAttribute("aria-label", "在本页定位");
                search.value = pos.q || "";
                const table = body.createDiv();
                const paint = (n = 0) => {
                    table.empty();
                    const q = search.value.trim().replace(/^第(\d+)讲$/, "$1");
                    pos.q = search.value;
                    pos.n = n;
                    const filtered = rows.filter(
                        (r) =>
                            !q ||
                            (dense && /^[\dA-Z.]+$/i.test(q)
                                ? r.code === q
                                : [r.raw, r.group].join(" ").includes(q)),
                    );
                    const selected =
                        dense || q
                            ? filtered
                            : [
                                  ...sorted,
                                  ...rows.filter(
                                      (r) => !available(r.ref) && !(r.other && available(r.other)),
                                  ),
                              ];
                    const slice = selected.slice(n, n + 25);
                    count.setText(
                        "局部导航 · " +
                            (dense
                                ? "含 " + sourceRows.length + " 条带页码表行"
                                : (q ? "按原文顺序" : "笔记优先") +
                                  " · 可定位 " +
                                  usable.length +
                                  " / " +
                                  rows.length +
                                  " 项") +
                            " · " +
                            (slice.length
                                ? n + 1 + "–" + (n + slice.length) + " / " + selected.length
                                : "无匹配") +
                            "。范围、未分类与历史限制见原笔记。",
                    );
                    let last = "";
                    for (const { group, code, context, ref, other, raw, additional } of slice) {
                        const pdf = ref.path.endsWith(".pdf") && ref.mark;
                        if (group !== last && group !== "原文") {
                            table.createEl("h3", { text: group });
                            last = group;
                        }
                        const main = other || ref,
                            ok = available(main),
                            target = main.path;
                        const role = main.label.includes("变式")
                            ? "变式"
                            : /^例\d/.test(main.label)
                              ? "例题"
                              : /训练|练习/.test(main.label)
                                ? "练习"
                                : target.split("/").slice(1, -1).pop() || "条目";
                        const left =
                            dense && code && !code.includes("[[")
                                ? code
                                : context && context.length <= 23 && !context.includes("[[")
                                  ? context
                                  : role;
                        const entry = table.createDiv("gk-row");
                        entry.createSpan({ text: left });
                        if (ok && (!pdf || other)) {
                            const a = button(entry, main.label, () => open(main.to), "gk-link");
                            a.title = main.to;
                            a.dataset.dest = main.to;
                        } else
                            entry.createEl("strong", { text: main.label + (ok ? "" : " · 未核") });
                        if (pdf) {
                            const cell = entry.createDiv("gk-pages");
                            for (const doc of [ref, ...(additional || [])]) {
                                if (available(doc))
                                    page(
                                        cell,
                                        doc.to,
                                        (other && doc.label !== doc.mark.slice(5)
                                            ? doc.label + " · "
                                            : "") +
                                            "第 " +
                                            doc.mark.slice(5) +
                                            " 页",
                                    );
                                else cell.createSpan({ text: doc.label + " · 位置未核" });
                            }
                        } else
                            entry.createSpan({
                                text: pdf
                                    ? "未核位置"
                                    : raw.match(/电子\s*\d+页/)?.[0] || (!ok ? "原文" : ""),
                            });
                    }
                    const nav = bar(table);
                    if (n) button(nav, "上一页", () => paint(n - 25));
                    if (n + 25 < selected.length) button(nav, "下一页", () => paint(n + 25));
                    scroll.scrollTop = 0;
                };
                search.oninput = () => paint();
                paint(pos.n || 0);
                if (file.parent?.path === model.subject) {
                    const more = body.createEl("details");
                    table.before(more);
                    more.createEl("summary", { text: "同科目录的其他原文件 · 不代表课程关系" });
                    more.ontoggle = () => {
                        if (!more.open) return;
                        more.querySelectorAll("button").forEach((x) => x.remove());
                        const seen = new Set(links.map((x) => x.path));
                        for (const f of file.parent.children)
                            if (
                                f instanceof TFile &&
                                f !== file &&
                                f.extension === "md" &&
                                !seen.has(f.path)
                            ) {
                                const p = f.path;
                                button(more, f.basename, () => {
                                    if (v.getAbstractFileByPath(p) !== f) return clr();
                                    return this.native(p);
                                });
                            }
                    };
                }
            } else {
                const problem = kind === "question",
                    src = readerRefs(blocks.Source).filter(
                        (x) => x.path.endsWith(".pdf") && x.mark,
                    );
                const proof = blocks["Original Evidence"];
                const pdfs = src.length
                    ? src
                    : readerRefs(proof.split(/参考答案定位|答案定位/)[0]).filter(
                          (x) => x.path.endsWith(".pdf") && x.mark,
                      );
                const pages = [...new Map(pdfs.map((l) => [l.to, l])).values()];
                const head = bar();
                for (const l of pages.slice(0, 4)) {
                    if (!exact(this.app, l)) {
                        head.createSpan({ text: "原件位置未核" });
                        continue;
                    }
                    const answer =
                        /答案|解析/.test(l.to) || proof.split("参考答案定位：")[1]?.includes(l.to);
                    page(
                        head,
                        l.to,
                        (answer ? "含解答" : "原件") + " · 第 " + l.mark.slice(5) + " 页",
                    );
                }
                if (pages.length > 4) head.createSpan({ text: "其余见来源与原始证据" });
                if (pages[0] && exact(this.app, pages[0]))
                    button(head, "并排对照", () => open(pages[0].to, true));
                const warnings = blocks["Error Boundaries"];
                if (/事实有误|笔误|核准的是|存在争议|原答案有误|原题有误/.test(warnings)) {
                    const flag = body.createDiv("gk-warn");
                    flag.setText("原材料有校正或使用限制。");
                    button(flag, "核对边界", () => select("Error Boundaries"));
                }
                if ([...this.related].some((id) => !this.host.dataManager.resolveGaokaoEntity(id)))
                    line("关联知识在当前库未唯一核实。");
                const nav = bar();
                nav.addClass("gk-nav");
                const pane = body.createDiv("gk-pane");
                const primary = problem
                    ? ["Prompt", "Solution Skeleton", "Detailed Solution"]
                    : ["Core Idea", "Prompt", "Error Boundaries"];
                const select = async (name: string, pick?: string) => {
                    if (!live() || !Object.prototype.hasOwnProperty.call(blocks, name)) return;
                    if (this.part) this.child.removeChild(this.part);
                    const component = (this.part = this.child.addChild(new Component()));
                    pos.section = name;
                    pos.mark = undefined;
                    pane.empty();
                    scroll.scrollTop = 0;
                    nav.querySelectorAll("button").forEach((a) =>
                        a.setAttribute("aria-pressed", String(a.textContent === labels[name])),
                    );
                    menu.value = primary.includes(name) ? "" : name;
                    const box = pane.createDiv();
                    box.dataset.section = name;
                    const raw = blocks[name];
                    if (name === "Prompt" && model.capture && !raw)
                        box.createEl("p", {
                            text: "原始题图 · 题面尚未转写，图片可能含批注。",
                            cls: "gk-warn",
                        });
                    const matches = [...raw.matchAll(/([a-z])：(!\[\[[^\]]+\]\])/g)];
                    if (
                        name === "Prompt" &&
                        matches.length >= 3 &&
                        matches.every((m, i) => m[1] === String.fromCharCode(97 + i)) &&
                        !raw
                            .slice(matches[0].index)
                            .replace(/([a-z])：(!\[\[[^\]]+\]\])/g, "")
                            .trim()
                    ) {
                        await render(box.createDiv(), raw.slice(0, matches[0].index), component);
                        const grid = box.createDiv("gk-figures");
                        for (const match of matches) {
                            if (!live() || !box.isConnected) return;
                            const fig = grid.createEl("figure");
                            fig.createEl("figcaption", { text: match[1] });
                            await render(fig, match[2], component);
                            fig.querySelector("img")?.setAttribute(
                                "aria-label",
                                "放大或还原图 " + match[1],
                            );
                        }
                    } else
                        await render(
                            box,
                            raw || (model.capture && name === "Prompt" ? proof : "原文此节为空。"),
                            component,
                        );
                    if (!live() || !box.isConnected || name !== "Prompt") return;
                    const nums = raw.match(/（\d{1,2}）/g) || [],
                        circled = raw.match(/[①-⑳]/g) || [];
                    const tokens = [
                        ...(nums.length > 1 && nums.every((s, i) => s === "（" + (i + 1) + "）")
                            ? nums
                            : []),
                        ...(circled.length > 1 &&
                        circled.every((s, i) => s.charCodeAt(0) === 9312 + i)
                            ? circled
                            : []),
                    ];
                    if (!tokens.length) return;
                    const parts = bar();
                    pane.prepend(parts);
                    for (const token of tokens) {
                        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
                        let cur: Node;
                        const found: Text[] = [];
                        while ((cur = walk.nextNode()))
                            if (
                                cur.textContent.includes(token) &&
                                !cur.parentElement.closest("a,code,.math,table")
                            )
                                found.push(cur as Text);
                        if (found.length !== 1 || raw.split(token).length !== 2) continue;
                        const start = found[0].splitText(found[0].data.indexOf(token));
                        start.splitText(token.length);
                        const mark = document.createElement("span");
                        start.replaceWith(mark);
                        mark.appendChild(start);
                        mark.className = "gk-target";
                        const choose = () => {
                            pos.mark = token;
                            box.querySelectorAll(".chosen").forEach((a) => a.removeClass("chosen"));
                            mark.addClass("chosen");
                            parts
                                .querySelectorAll("button")
                                .forEach((b) =>
                                    b.setAttribute("aria-pressed", String(b.textContent === token)),
                                );
                        };
                        const b = button(
                            parts,
                            token,
                            () => {
                                choose();
                                mark.scrollIntoView({ block: "center", behavior: "instant" });
                            },
                            "gk-pick",
                        );
                        b.setAttribute("aria-label", "定位原文标记 " + token);
                        if (pick === token) choose();
                    }
                };
                for (const k of primary) button(nav, labels[k], () => select(k));
                const menu = nav.createEl("select");
                menu.setAttribute("aria-label", "更多章节");
                menu.createEl("option", { text: "更多章节", value: "" }).disabled = true;
                for (const k of Object.keys(labels))
                    if (!primary.includes(k))
                        menu.createEl("option", { text: labels[k], value: k });
                menu.onchange = () => void select(menu.value);
                await select(pos.section || primary[0], pos.mark);
            }
            if (restore && live()) {
                const set = () => {
                    scroll.scrollTop = pos.y;
                };
                set();
                let moved = false;
                for (const k of ["pointerdown", "keydown", "wheel", "touchstart"])
                    scroll.addEventListener(k, () => (moved = true), { once: true, passive: true });
                void Promise.allSettled(
                    [...scroll.querySelectorAll("img")].map((img) => img.decode()),
                ).then(() =>
                    requestAnimationFrame(() => {
                        if (live() && !moved && this.current === pos) set();
                    }),
                );
            }
        } catch {
            if (this.generation === mine)
                this.withdraw(path, "暂时无法核对当前版本，请查看原笔记。");
        }
    }
}
