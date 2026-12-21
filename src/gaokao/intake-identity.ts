import { App, parseYaml, TFile } from "obsidian";

import type { PreparedGaokaoImageEvidence } from "src/gaokao/image-evidence";
import { validateGaokaoFrontmatter } from "src/gaokao/schema";
import { getGaokaoNoteTemplate } from "src/gaokao/workflow";

interface ExistingCapture {
    file: TFile;
    id: string;
    content: string;
    meta: Record<string, unknown>;
}

// Use the immutable image bytes to find candidates, never as a question key.
// Read the actual note even when indexing failed or its cache is behind.
export async function findCapture(app: App, template: ReturnType<typeof getGaokaoNoteTemplate>,
    title: string, knowledgeId: string, position: string, images: readonly PreparedGaokaoImageEvidence[],
): Promise<ExistingCapture | undefined> {
    const stem = template.defaultFolder + "/" + title;
    const links = app.metadataCache?.resolvedLinks;
    const normalize = (s: string) => s.trim().normalize("NFC");
    const matches: ExistingCapture[] = [];
    let conflict = false;
    for (const file of app.vault.getMarkdownFiles()) {
        const path = file.path.normalize("NFC");
        const sourceLinks = links?.[file.path];
        if (path !== stem.normalize("NFC") + ".md" && !path.startsWith(stem.normalize("NFC") + " (") &&
            !images.some(img => sourceLinks?.[img.attachmentPath]) &&
            !app.metadataCache?.getFileCache(file)?.headings?.some(h =>
                h.level === 1 && normalize(h.heading) === normalize(title))) continue;
        const content = await app.vault.read(file);
        const text = content.replace(/\r\n/g, "\n");
        if (normalize(text.match(/^# (.+)$/m)?.[1] ?? "") !== normalize(title)) continue;
        const source = text.split(/^## Source\s*$/m);
        if (source.length === 1) continue;
        const section = source[1].split(/^## /m)[0].trim();
        const loc = section.match(/^题目定位：(.+)$/m)?.[1] ?? "";
        if (normalize(loc) !== normalize(position)) continue;
        const header = text.match(/^---\n([\s\S]+?)\n---\n/);
        if (!header) continue;
        const meta = parseYaml(header[1]) as Record<string, unknown>;
        if (!meta || meta.subject !== template.subject || meta.entity_type !== template.entityType ||
            meta.workflow_kind !== template.workflowKind || meta.knowledge_type !== template.knowledgeType)
            continue;
        if (template.entityType === "problem_case" && meta.source !== "image_capture") continue;
        if (!section.includes("[[资源/图片/")) continue;
        const evidence = text.split(/^## Original Evidence\s*$/m);
        const expected = images.map(i => "[[" + i.attachmentPath + "]]");
        if (position) expected.push("题目定位：" + position);
        const original = images.flatMap(i => ["![[" + i.attachmentPath + "]]", "SHA-256: " + i.sha256]);
        const lines = (s: string) => s.split("\n").map(normalize).filter(Boolean).join("\n");
        const validated = validateGaokaoFrontmatter(meta);
        if (source.length !== 2 || evidence.length !== 2 ||
            lines(section) !== lines(expected.join("\n")) ||
            lines(evidence[1].split(/^## /m)[0]) !== original.join("\n") ||
            (knowledgeId && JSON.stringify(meta.knowledge_ids) !== JSON.stringify([knowledgeId])) ||
            validated.kind !== "valid") {
            conflict = true;
            continue;
        }
        matches.push({file, id: validated.entity.gaokao_id, content, meta});
    }
    if (conflict || matches.length > 1)
        throw new Error("同名资料的题位、关联或原图不唯一，请核对来源、版本、小问和完整图组后再确认。");
    return matches[0];
}
