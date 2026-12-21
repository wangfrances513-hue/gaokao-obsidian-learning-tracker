// Shared by the offline inventory and a single open document. No discovery or vault IO.
import { GAOKAO_SUBJECTS, validateGaokaoFrontmatter } from "../gaokao/schema";
export const labels: Record<string, string> = {
    Source: "来源",
    Prompt: "题面",
    Cues: "回忆线索",
    "Core Idea": "核心思路",
    "Error Boundaries": "易错边界",
    "Solution Skeleton": "解题步骤",
    "Original Evidence": "原始证据",
    "Detailed Solution": "详细解析",
    "Deep Dive": "拓展",
    "Variant Pool": "变式",
};
export type Link = { to: string; path: string; mark: string; label: string; embed: boolean };
export function readerRefs(line: string): Link[] {
    return [...line.matchAll(/(!?)\[\[([^|\]\n]+?)(?:\|([^\]\n]+))?\]\]/g)].map((m) => {
        const to = m[2].replace(/\\$/, "").trim(),
            [raw, mark = ""] = to.split("#");
        const path =
            raw &&
            raw.includes("/") &&
            !/(^|\/)(?:\.{0,2})(?:\/|$)|[:\\]/.test(raw) &&
            to.split("#").length <= 2
                ? /\.(pdf|md|png|jpg|jpeg|gif|webp|json|mp3|mp4|zip|doc|docx|xlsx|canvas|svg)$/i.test(
                      raw,
                  )
                    ? raw
                    : raw + ".md"
                : "";
        return {
            to,
            path,
            mark,
            label: m[3]?.trim() || raw.split("/").pop().replace(/\.md$/i, ""),
            embed: !!m[1],
        };
    });
}
export function header(text: string) {
    return text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
}
export function classify(
    path: string,
    text: string,
    fm: unknown,
    unique: (id: string) => boolean,
    present: (p: string) => boolean,
) {
    const subject = path.split("/")[0],
        title = text.match(/^# (.+)$/m)?.[1],
        valid = validateGaokaoFrontmatter(fm);
    const plain = text.replace(/^~~~text[ \t]*\n[\s\S]*?^~~~[ \t]*$/gm, (t) =>
        " ".repeat(t.length),
    );
    const links = readerRefs(plain).map((l) =>
            l.to.startsWith("#") && l.mark && !l.mark.includes("#") ? { ...l, path } : l,
        ),
        blocks: Record<string, string> = {},
        out = (kind: string, reason = "", id = "", capture = false) => ({
            kind,
            reason,
            id,
            subject,
            title,
            links,
            blocks,
            capture,
        });
    if (!GAOKAO_SUBJECTS.some((s) => s === subject)) return out("native", "outside");
    if (
        !title ||
        text.match(/^# .+$/gm)?.length !== 1 ||
        (/^---\n/.test(text) && !header(text)) ||
        /^ *~~~|^ *\x60\x60\x60|<\s*(?:iframe|script|object|audio|video|input|img)\b|!\[[^\[]|^ *- \[[ xX]\]/im.test(
            plain,
        )
    )
        return out("unsupported", "syntax");
    const h = [...plain.matchAll(/^## (.+)$/gm)];
    if (valid.kind !== "ordinary") {
        if (
            valid.kind !== "valid" ||
            valid.entity.subject !== subject ||
            !unique(valid.entity.gaokao_id)
        )
            return out("unsupported", "identity");
        const e = valid.entity;
        if (e.entity_type === "resource_unit") return out("native", "resource");
        if (h.map((m) => m[1].trim()).join("/") !== Object.keys(labels).join("/"))
            return out("unsupported", "sections");
        h.forEach(
            (m, i) =>
                (blocks[m[1].trim()] = text.slice(m.index + m[0].length, h[i + 1]?.index).trim()),
        );
        const question = e.entity_type === "problem_case",
            capture = (fm as { source?: string })?.source === "image_capture";
        const lead = question ? "Prompt" : "Core Idea";
        if (!blocks[lead] && !(capture && question && blocks["Original Evidence"]))
            return out("unsupported", "empty");
        if (
            links.some(
                (x) =>
                    x.embed &&
                    (!/\.(?:png|jpg|jpeg|gif|webp|pdf)$/i.test(x.path) ||
                        !present(x.path) ||
                        (!!x.mark && !(/\.pdf$/i.test(x.path) && /^page=[1-9]\d*$/.test(x.mark)))),
            )
        )
            return out("unsupported", "embed");
        const media = readerRefs(blocks["Original Evidence"]).filter((x) => x.embed);
        if (capture) {
            const src = readerRefs(blocks.Source);
            const pins = [...blocks["Original Evidence"].matchAll(/SHA-256:\s*([0-9a-f]{64})/gi)];
            if (
                !src.length ||
                src.length !== media.length ||
                pins.length !== src.length ||
                src.some(
                    (x, i) =>
                        x.path !== media[i].path || !x.path.endsWith("/" + pins[i][1] + ".png"),
                )
            )
                return out("unsupported", "capture");
        }
        return out(question ? "question" : "knowledge", "", e.gaokao_id, capture);
    }
    if (header(text) || /^## (Prompt|Core Idea|Original Evidence)$/m.test(text))
        return out("native", "other-schema");
    const rows = text
        .split("\n")
        .filter((l) => l.startsWith("|") && l.includes(".pdf#page=") && readerRefs(l).length);
    if (
        !/知识库|Qualified Freeze/.test(title) &&
        rows.length >= 30 &&
        /^\|[^\n]*(讲次|原编号|电子页)/m.test(text)
    )
        return out("dense");
    if (
        (links.some((l) => l.path.startsWith(subject + "/") && l.path.endsWith(".md")) &&
            (links.length >= 2 || /目录|索引|知识库|入口/.test(title))) ||
        (links.some((l) => l.path.endsWith(".pdf") && l.mark) &&
            /题|讲义|教程|试卷|阅读|真题|作答/.test(text))
    )
        return out("course");
    return out("native", "prose");
}
