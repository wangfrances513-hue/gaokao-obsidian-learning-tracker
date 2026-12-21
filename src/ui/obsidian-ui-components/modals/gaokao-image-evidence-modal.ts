import { App, Modal, Setting } from "obsidian";

import {
    GAOKAO_IMAGE_SUBJECTS,
    GaokaoImageAttachmentDisposition,
    GaokaoImageSubject,
} from "src/gaokao/image-evidence";
import {
    GAOKAO_NOTE_TEMPLATES,
    GaokaoNoteTemplateId,
    getGaokaoNoteTemplate,
} from "src/gaokao/workflow";

export interface GaokaoImageEvidenceKnowledgeChoice {
    readonly id: string;
    readonly path: string;
    readonly subject: GaokaoImageSubject;
}

export interface GaokaoImageEvidenceDraft {
    readonly file: File;
    readonly additionalFiles?: readonly File[];
    readonly position?: string;
    readonly activate?: boolean;
    readonly subject: GaokaoImageSubject;
    readonly templateId: GaokaoNoteTemplateId;
    readonly title: string;
    readonly knowledgeId: string;
}

export interface GaokaoImageEvidenceConfirmation {
    readonly summary?: readonly string[];
    readonly subject: GaokaoImageSubject;
    readonly templateId: GaokaoNoteTemplateId;
    readonly templateLabel: string;
    readonly entityType: "knowledge_point" | "problem_case";
    readonly folder: string;
    readonly knowledgeId: string;
    readonly knowledgePath: string;
    readonly attachmentDisposition: GaokaoImageAttachmentDisposition;
    readonly attachmentPath: string;
    readonly notePath: string;
    readonly sha256: string;
    readonly byteLength: number;
    readonly canonicalKind: "jpeg" | "png";
    readonly capturedYear: string;
    readonly capturedMonth: string;
    readonly duplicateRisk: {
        readonly exactMatchPaths: readonly string[];
    };
    readonly sourceHintWarnings: readonly string[];
}

export interface GaokaoImageEvidenceModalPlan<TPlan> {
    readonly confirmation: GaokaoImageEvidenceConfirmation;
    readonly plan: TPlan;
}

export interface GaokaoImageEvidenceModalOptions<TPlan> {
    readonly knowledgePoints: readonly GaokaoImageEvidenceKnowledgeChoice[];
    readonly onPlan: (
        draft: GaokaoImageEvidenceDraft,
    ) => Promise<GaokaoImageEvidenceModalPlan<TPlan>>;
    readonly onCommit: (plan: TPlan) => Promise<void>;
}

export type GaokaoImageEvidenceModalResult = "success" | "cancelled";

function errorMessage(error: unknown, fallback: string): string {
    return error instanceof Error ? error.message : fallback;
}

export class GaokaoImageEvidenceModal<TPlan> extends Modal {
    private readonly waitForClose: Promise<GaokaoImageEvidenceModalResult>;
    private resolvePromise: (result: GaokaoImageEvidenceModalResult) => void = () => undefined;
    private readonly options: GaokaoImageEvidenceModalOptions<TPlan>;
    private subject: GaokaoImageSubject = "数学";
    private templateId: GaokaoNoteTemplateId = "math_concept";
    private title = "";
    private knowledgeId = "";
    private selectedFile: File | null = null;
    private busy = false;
    private settled = false;
    private commitAttempted = false;
    private closedWhileBusy = false;
    private planned: GaokaoImageEvidenceModalPlan<TPlan> | null = null;

    static capture<TPlan>(
        app: App,
        options: GaokaoImageEvidenceModalOptions<TPlan>,
    ): Promise<GaokaoImageEvidenceModalResult> {
        const modal = new GaokaoImageEvidenceModal<TPlan>(app, options);
        modal.open();
        return modal.waitForClose;
    }

    private constructor(app: App, options: GaokaoImageEvidenceModalOptions<TPlan>) {
        super(app);
        this.options = options;
        this.waitForClose = new Promise((resolve) => {
            this.resolvePromise = resolve;
        });
        this.modalEl.addClass("gaokao-workflow-modal");
    }

    onOpen(): void {
        this.renderDraft();
    }

    private renderDraft(): void {
        this.contentEl.empty();
        this.setTitle("捕获 GAOKAO 图片证据");
        this.contentEl.createDiv({
            cls: "gaokao-workflow-help",
            text: "同一题的多张 JPEG 或 PNG 可一起选择。同图多题可分别指定题名或题位。MIME 与文件名只是提示，字节签名才是依据。",
        });
        this.contentEl.createDiv({
            cls: "gaokao-workflow-help",
            text: "隐私提示：本切片不会移除 EXIF 或其他图片元数据；请在选择前确认图片可安全保存在 Vault 中。不会访问网络。",
        });

        const fileSetting = new Setting(this.contentEl)
            .setName("本地图片")
            .setDesc("单张最大 26,214,400 字节。");
        const input = fileSetting.controlEl.createEl("input");
        input.type = "file";
        input.accept = ".jpg,.jpeg,.png,image/jpeg,image/png";
        input.multiple = true;
        let extra: File[] = [];
        input.addEventListener("change", () => {
            const files = input.files;
            this.selectedFile = files !== null && files.length > 0 ? files[0] : null;
            extra = Array.from(files ?? []).slice(1);
            fileSetting.setDesc(
                this.selectedFile === null
                    ? "请选择本地图片。"
                    : `${this.selectedFile.name}（另有${extra.length} 张）｜${this.selectedFile.size} 字节`,
            );
        });

        const templateSelect = this.contentEl.ownerDocument.createElement("select");
        const knowledgeSelect = this.contentEl.ownerDocument.createElement("select");
        const routePreview = this.contentEl.ownerDocument.createElement("div");
        routePreview.className = "gaokao-workflow-help";
        const selectedKnowledge = this.contentEl.ownerDocument.createElement("div");
        selectedKnowledge.className = "gaokao-workflow-help";
        const updateKnowledgeDisplay = () => {
            if (this.currentTemplate().entityType !== "problem_case") {
                selectedKnowledge.textContent =
                    "知识类模板会创建新的 knowledge_point，无需关联已有知识点。";
                return;
            }
            const choice = this.currentKnowledgeChoice();
            selectedKnowledge.textContent =
                choice === undefined
                    ? "尚未选择知识点。"
                    : `已选知识点：${choice.path}｜${choice.id}`;
        };
        const rebuildKnowledgeOptions = () => {
            knowledgeSelect.replaceChildren();
            const empty = this.contentEl.ownerDocument.createElement("option");
            empty.text = "请选择一个知识点";
            empty.value = "";
            knowledgeSelect.appendChild(empty);
            for (const choice of this.subjectKnowledgeChoices()) {
                const option = this.contentEl.ownerDocument.createElement("option");
                option.text = `${choice.path}｜${choice.id}`;
                option.value = choice.id;
                knowledgeSelect.appendChild(option);
            }
            this.knowledgeId = "";
            knowledgeSelect.value = "";
            updateKnowledgeDisplay();
        };
        const knowledgeSetting = new Setting(this.contentEl)
            .setName("关联知识点")
            .setDesc("题例类必须选择当前科目的唯一有效 knowledge_point；知识类不需要。");
        knowledgeSetting.controlEl.appendChild(knowledgeSelect);
        knowledgeSetting.infoEl.appendChild(selectedKnowledge);
        const updateRouteDisplay = () => {
            const template = this.currentTemplate();
            routePreview.textContent = `模板：${template.label}｜${template.id}\n实体：${template.entityType}\n默认目录：${template.defaultFolder}`;
            const requiresKnowledge = template.entityType === "problem_case";
            knowledgeSetting.settingEl.classList.toggle("sr-is-hidden", !requiresKnowledge);
            if (!requiresKnowledge) this.knowledgeId = "";
            knowledgeSelect.value = this.knowledgeId;
            updateKnowledgeDisplay();
        };
        const rebuildTemplateOptions = () => {
            templateSelect.replaceChildren();
            const templates = this.subjectTemplates();
            for (const template of templates) {
                const option = this.contentEl.ownerDocument.createElement("option");
                option.text = template.label;
                option.value = template.id;
                templateSelect.appendChild(option);
            }
            if (!templates.some((template) => template.id === this.templateId)) {
                const first = templates[0];
                if (first === undefined) throw new Error("当前科目没有可用的 GAOKAO 模板。");
                this.templateId = first.id;
            }
            templateSelect.value = this.templateId;
            updateRouteDisplay();
        };

        new Setting(this.contentEl).setName("科目").addDropdown((dropdown) => {
            for (const subject of GAOKAO_IMAGE_SUBJECTS) dropdown.addOption(subject, subject);
            dropdown.setValue(this.subject).onChange((value) => {
                this.subject = GAOKAO_IMAGE_SUBJECTS.find((subject) => subject === value) ?? "数学";
                this.knowledgeId = "";
                rebuildTemplateOptions();
                rebuildKnowledgeOptions();
            });
        });

        const templateSetting = new Setting(this.contentEl)
            .setName("模板")
            .setDesc("按照 Project Preview 选择；写入前仍可改选。");
        templateSetting.controlEl.appendChild(templateSelect);
        templateSetting.infoEl.appendChild(routePreview);
        templateSelect.addEventListener("change", () => {
            this.templateId = templateSelect.value as GaokaoNoteTemplateId;
            this.knowledgeId = "";
            updateRouteDisplay();
        });

        new Setting(this.contentEl).setName("笔记标题").addText((text) =>
            text
                .setPlaceholder("必填")
                .setValue(this.title)
                .onChange((value) => (this.title = value)),
        );
        let position = "";
        new Setting(this.contentEl).setName("题目定位（可选）")
            .setDesc("同名题可注明来源、版本、题号、小问或不同条件。")
            .addText(field => field.onChange(value => { position = value; }));
        this.contentEl.appendChild(knowledgeSetting.settingEl);
        const activate = new Setting(this.contentEl).setName("新建后加入学习与复习")
            .setDesc("默认只收录。复用已有资料时保留原状态。").controlEl.createEl("input");
        activate.type = "checkbox";

        knowledgeSelect.addEventListener("change", () => {
            this.knowledgeId = knowledgeSelect.value;
            updateKnowledgeDisplay();
        });
        rebuildTemplateOptions();
        rebuildKnowledgeOptions();

        const actionSetting = new Setting(this.contentEl);
        actionSetting.addButton((button) =>
            button.setButtonText("取消").onClick(() => {
                if (this.busy) return;
                this.close();
            }),
        );
        actionSetting.addButton((button) =>
            button
                .setButtonText("生成确认计划")
                .setCta()
                .onClick(async () => {
                    if (this.busy || this.planned !== null) return;
                    actionSetting.setErrorMessage(null);
                    if (this.selectedFile === null) {
                        actionSetting.setErrorMessage("请选择本地图片。");
                        return;
                    }
                    this.busy = true;
                    button.setDisabled(true);
                    try {
                        const planned = await this.options.onPlan({
                            file: this.selectedFile,
                            additionalFiles: extra,
                            activate: activate.checked,
                            position,
                            subject: this.subject,
                            templateId: this.templateId,
                            title: this.title,
                            knowledgeId: this.knowledgeId,
                        });
                        if (this.closedWhileBusy) return;
                        this.planned = Object.freeze({
                            confirmation: Object.freeze({ ...planned.confirmation }),
                            plan: planned.plan,
                        });
                        this.renderConfirmation();
                    } catch (error: unknown) {
                        if (!this.closedWhileBusy) {
                            actionSetting.setErrorMessage(
                                errorMessage(error, "无法生成确认计划。"),
                            );
                            button.setDisabled(false);
                        }
                    } finally {
                        this.busy = false;
                        if (this.closedWhileBusy && !this.settled) this.finish("cancelled");
                    }
                }),
        );
    }

    private renderConfirmation(): void {
        const planned = this.planned;
        if (planned === null) throw new Error("图片证据确认计划不存在。");
        const confirmation = planned.confirmation;
        this.contentEl.empty();
        this.setTitle("最终确认｜GAOKAO 图片证据");
        const disposition =
            confirmation.attachmentDisposition === "reused_existing"
                ? "复用现有附件"
                : "新建当前操作拥有的附件";
        const visibleLines = [
            ...(confirmation.summary ?? []),
            `科目：${confirmation.subject}`,
            `模板：${confirmation.templateLabel}｜${confirmation.templateId}`,
            `实体：${confirmation.entityType}`,
            `默认目录：${confirmation.folder}`,
            confirmation.entityType === "problem_case"
                ? `知识点：${confirmation.knowledgePath}｜${confirmation.knowledgeId}`
                : "知识点关联：不适用（当前笔记本身是 knowledge_point）",
            `附件处置：${disposition}`,
            `计划附件路径：${confirmation.attachmentPath}`,
            `计划笔记路径：${confirmation.notePath}`,
            "本次操作不会记录 Learning Event。",
        ];
        this.contentEl.createDiv({
            cls: "gaokao-workflow-help",
            text: visibleLines.join("\n"),
        });
        const technicalDetails = this.contentEl.createEl("details");
        technicalDetails.createEl("summary", { text: "技术详情" });
        technicalDetails.createDiv({
            cls: "gaokao-workflow-help",
            text: [
                `SHA-256：${confirmation.sha256}`,
                `字节长度：${confirmation.byteLength}`,
                `规范类型：${confirmation.canonicalKind}`,
                `本机捕获年月：${confirmation.capturedYear}-${confirmation.capturedMonth}`,
            ].join("\n"),
        });
        this.contentEl.createDiv({
            cls: "gaokao-workflow-help",
            text: "隐私提示：图片元数据（包括可能存在的 EXIF）将保持原样。确认后的 ID、路径、哈希、正文和 frontmatter 不会静默改变。",
        });
        if (confirmation.duplicateRisk.exactMatchPaths.length > 0) {
            this.contentEl.createDiv({
                cls: "gaokao-workflow-help",
                text: [
                    "精确字节重复风险：以下受管附件与来源图片完全相同：",
                    ...confirmation.duplicateRisk.exactMatchPaths.map((path) => `- ${path}`),
                ].join("\n"),
            });
        }
        if (confirmation.sourceHintWarnings.length > 0) {
            this.contentEl.createDiv({
                cls: "gaokao-workflow-help",
                text: confirmation.sourceHintWarnings.join("\n"),
            });
        }

        const actionSetting = new Setting(this.contentEl);
        actionSetting.addButton((button) =>
            button.setButtonText("取消").onClick(() => {
                if (this.busy) return;
                this.close();
            }),
        );
        actionSetting.addButton((button) =>
            button
                .setButtonText("确认写入并打开")
                .setCta()
                .onClick(async () => {
                    if (this.busy || this.commitAttempted) return;
                    this.busy = true;
                    this.commitAttempted = true;
                    button.setDisabled(true);
                    actionSetting.setErrorMessage(null);
                    try {
                        await this.options.onCommit(planned.plan);
                        this.finish("success");
                    } catch (error: unknown) {
                        if (!this.closedWhileBusy) {
                            actionSetting.setErrorMessage(
                                errorMessage(error, "图片证据写入失败。"),
                            );
                        }
                    } finally {
                        this.busy = false;
                        if (this.closedWhileBusy && !this.settled) this.finish("cancelled");
                    }
                }),
        );
    }

    private subjectKnowledgeChoices(): readonly GaokaoImageEvidenceKnowledgeChoice[] {
        return this.options.knowledgePoints.filter((choice) => choice.subject === this.subject);
    }

    private subjectTemplates() {
        return GAOKAO_NOTE_TEMPLATES.filter((template) => template.subject === this.subject);
    }

    private currentTemplate() {
        return getGaokaoNoteTemplate(this.templateId);
    }

    private currentKnowledgeChoice(): GaokaoImageEvidenceKnowledgeChoice | undefined {
        return this.subjectKnowledgeChoices().find((choice) => choice.id === this.knowledgeId);
    }

    private finish(result: GaokaoImageEvidenceModalResult): void {
        if (this.settled) return;
        this.settled = true;
        this.resolvePromise(result);
        this.close();
    }

    onClose(): void {
        this.contentEl.empty();
        if (this.settled) return;
        if (this.busy) {
            this.closedWhileBusy = true;
            return;
        }
        this.settled = true;
        this.resolvePromise("cancelled");
    }
}
