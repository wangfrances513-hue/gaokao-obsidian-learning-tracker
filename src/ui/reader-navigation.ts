import { Link, readerRefs } from "./structure";

type Row = {
    group: string;
    code: string;
    context: string;
    ref: Link;
    other?: Link;
    additional?: Link[];
    raw: string;
};

// Preserve document order, repeated targets and unresolved links for local search.
export function navigationRows(text: string, dense: boolean): Row[] {
    let section = "",
        chapter = "";
    const rows: Row[] = [];
    for (const raw of text.split("\n")) {
        if (/^##+ /.test(raw)) {
            section = raw.replace(/^#+ /, "");
            chapter = "";
        }
        if (/^第[一二三四五六七八九十百\d]+章[^[]*[:：]$/.test(raw)) chapter = raw.slice(0, -1);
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
                additional: list.filter((x) => x !== pdf && x.to.includes(".pdf#page=")),
            });
            for (const x of list.filter(
                (x) => x !== pdf && x !== other && !x.to.includes(".pdf#page="),
            ))
                rows.push({ group, code, context, ref: x, raw });
        } else for (const ref of list) rows.push({ group, code, context, ref, raw });
    }
    return rows;
}

// Default ordering is only for a directory without a query.
export function selectRows(
    rows: Row[],
    dense: boolean,
    q: string,
    sorted: Row[],
    available: (link: Link) => boolean,
): Row[] {
    if (!dense && !q) {
        return [
            ...sorted,
            ...rows.filter((r) => !available(r.ref) && !(r.other && available(r.other))),
        ];
    }
    if (!q) return rows;
    if (dense && /^[\dA-Z.]+$/i.test(q)) {
        const exact = rows.filter((row) => row.code === q);
        // A word may be a chapter title. Never widen a numbered lecture lookup.
        if (exact.length || !/^[A-Z]+$/i.test(q)) return exact;
    }
    return rows.filter((r) => [r.raw, r.group].join(" ").includes(q));
}
