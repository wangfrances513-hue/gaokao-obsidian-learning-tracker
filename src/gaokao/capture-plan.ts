import type { GaokaoImageSubject, PreparedGaokaoImageEvidence } from "./image-evidence";
import type { GaokaoImageEvidenceModalPlan } from "../ui/obsidian-ui-components/modals/gaokao-image-evidence-modal";
import {
    buildGaokaoNote,
    createGaokaoImageBodyEvidence,
    GaokaoNoteTemplateDefinition,
    GaokaoNoteTemplateId,
} from "./workflow";

export interface GaokaoImageCapturePlan {
    readonly image: PreparedGaokaoImageEvidence;
    readonly images: readonly PreparedGaokaoImageEvidence[];
    readonly position: string;
    readonly activate: boolean;
    readonly reuse: boolean;
    readonly subject: GaokaoImageSubject;
    readonly title: string;
    readonly knowledgeId: string;
    readonly knowledgePath: string;
    readonly templateId: GaokaoNoteTemplateId;
    readonly folder: string;
    readonly reviewTag: string;
    readonly gaokaoId: string;
    readonly notePath: string;
    readonly frontmatter: Readonly<Record<string, unknown>>;
    readonly noteContent: string;
}

function freezeFrontmatter(
    frontmatter: Record<string, unknown>,
): Readonly<Record<string, unknown>> {
    const frozen: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(frontmatter)) {
        frozen[key] = Array.isArray(value) ? Object.freeze([...value]) : value;
    }
    return Object.freeze(frozen);
}

type CaptureInput = Omit<GaokaoImageCapturePlan, "reuse" | "frontmatter" | "noteContent">;

// Preview and final validation must serialize the same ordered images and enrollment choice.
export function buildCaptureNote(input: CaptureInput) {
    const {
        templateId,
        gaokaoId,
        title,
        folder,
        knowledgeId,
        reviewTag,
        activate,
        position,
        image,
        images,
    } = input;
    return buildGaokaoNote({
        roundFlow: true,
        templateId,
        gaokaoId,
        title,
        folder,
        source: "image_capture",
        knowledgeIds: knowledgeId ? [knowledgeId] : [],
        reviewTag,
        activate,
        position,
        bodyEvidence: createGaokaoImageBodyEvidence(image.attachmentPath, image.sha256),
        additionalEvidence: images
            .slice(1)
            .map((i) => createGaokaoImageBodyEvidence(i.attachmentPath, i.sha256)),
    });
}

export function confirmCapture(
    input: CaptureInput,
    template: GaokaoNoteTemplateDefinition,
    generated: ReturnType<typeof buildCaptureNote>,
    existing?: { meta: Record<string, unknown>; content: string } | null,
): GaokaoImageEvidenceModalPlan<GaokaoImageCapturePlan> {
    const plan = Object.freeze({
        ...input,
        reuse: !!existing,
        frontmatter: freezeFrontmatter(existing?.meta ?? generated.frontmatter),
        noteContent: existing?.content ?? generated.content,
    });
    const { gaokaoId, title, position, images } = plan;
    return Object.freeze({
        confirmation: Object.freeze({
            summary: Object.freeze([
                (plan.reuse
                    ? "复用原 ID，保留原学习状态 "
                    : plan.activate
                      ? "新建并加入学习 "
                      : "只收录，不加入复习 ") + gaokaoId,
                "题名 " + title + (position ? " · " + position : ""),
                ...images
                    .slice(1)
                    .map(
                        (i) =>
                            (i.disposition === "reused_existing" ? "复用 " : "新建 ") +
                            i.attachmentPath +
                            " · " +
                            i.byteLength +
                            " 字节",
                    ),
                ...images.slice(1).flatMap((i) => i.duplicateRisk.sourceHintWarnings),
            ]),
            subject: plan.subject,
            templateId: template.id,
            templateLabel: template.label,
            entityType: template.entityType,
            folder: template.defaultFolder,
            knowledgeId: plan.knowledgeId,
            knowledgePath: plan.knowledgePath,
            attachmentDisposition: plan.image.disposition,
            attachmentPath: plan.image.attachmentPath,
            notePath: plan.notePath,
            sha256: plan.image.sha256,
            byteLength: plan.image.byteLength,
            canonicalKind: plan.image.kind,
            capturedYear: plan.image.capturedYear,
            capturedMonth: plan.image.capturedMonth,
            duplicateRisk: Object.freeze({
                exactMatchPaths: Object.freeze([...plan.image.duplicateRisk.exactMatchPaths]),
            }),
            sourceHintWarnings: plan.image.duplicateRisk.sourceHintWarnings,
        }),
        plan,
    });
}
