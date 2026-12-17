import { validCaseRegister } from "./case-register.js";
import { validCaseCourt } from "./courts/case-court.js";
import { validateProcessPleadingDraft } from "./process-pleading-draft.js";
import { validAnswerCorrections } from "./answer-corrections.js";
import { validThreadEvidence } from "./thread-evidence.js";
import { validThreadSummary } from "./thread-summary.js";
import { validCaseChronology } from "./case-chronology.js";
import { validCaseOverview } from "./case-overview.js";
import { validCaseWork } from "./case-work.js";
import { validLongDocument } from "./long-document.js";
import { validAnswerDocument } from "./answer-document.js";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateProcessPleadingState } from "./process-pleading-state.js";
import { validateCourtAnalysisState } from "./court-analysis-state.js";
import { validateChronologyState } from "./chronology-state.js";
import { validateContractAnalysisState } from "./contract-analysis-state.js";
import { validateOrderedCaseWorkflowState } from "./ordered-case-workflow-state.js";
export const WORKSPACE_FOLDER_PURPOSES = ["TEMPLATES", "CASE_LAW", "RULES"];
const FACT_MATRICES_MAX = 8;
const FACT_MATRICES_MAX_CHARS = 4_000_000;
function validFactMatrices(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return undefined;
    const entries = Object.entries(value)
        .filter((entry) => {
        const item = entry[1];
        return entry[0].length <= 200 && Boolean(item) && typeof item.at === "string" && item.value !== undefined;
    })
        .sort((a, b) => b[1].at.localeCompare(a[1].at))
        .slice(0, FACT_MATRICES_MAX);
    const kept = {};
    let size = 0;
    for (const [key, item] of entries) {
        size += JSON.stringify(item).length;
        if (size > FACT_MATRICES_MAX_CHARS)
            break;
        kept[key] = item;
    }
    return Object.keys(kept).length ? kept : undefined;
}
const CASE_ID = /^case_[a-f0-9]{32}$/;
const FOLDER_ID = /^folder_[a-f0-9]{32}$/;
const ITEM_ID = /^(?:upload|template)_[a-f0-9]{32}$/;
const DOCUMENT_ID = /^[a-z][a-z0-9-]*_[a-f0-9]{16,64}$/;
const MESSAGE_ID = /^[a-z][a-z0-9-]*_[a-f0-9]{16,64}$/;
const ARTIFACT_ID = /^artifact_[a-f0-9]{32}$/;
function defaultRootDir() {
    return path.resolve(process.env.LEX_DATA_DIR ??
        path.join(os.homedir(), ".lex-machina", "data"));
}
function cleanFolderName(value) {
    const name = value
        .normalize("NFKC")
        .replace(/[\x00-\x1f\x7f]/g, "")
        .trim();
    if (!name ||
        name === "." ||
        name === ".." ||
        name.includes("/") ||
        name.includes("\\") ||
        name.length > 120) {
        throw new Error("WORKSPACE_FOLDER_NAME_INVALID");
    }
    return name;
}
function safeMessage(input) {
    if (!MESSAGE_ID.test(input.messageId) ||
        !["user", "assistant", "system"].includes(input.role) ||
        typeof input.content !== "string" ||
        input.content.length > 80_000 ||
        !input.content.trim() ||
        typeof input.createdAt !== "string" ||
        input.createdAt.length > 64 ||
        (input.meta !== undefined &&
            (typeof input.meta !== "string" || input.meta.length > 8_000))) {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    const citations = (input.documentCitations ?? []).slice(0, 400).map((citation) => {
        if (typeof citation.citationId !== "string" ||
            citation.citationId.length > 96 ||
            typeof citation.marker !== "string" ||
            citation.marker.length > 160 ||
            typeof citation.label !== "string" ||
            citation.label.length > 160 ||
            !DOCUMENT_ID.test(citation.documentId) ||
            !Number.isInteger(citation.chunkIndex) ||
            citation.chunkIndex < 0 ||
            !Number.isInteger(citation.pageStart) ||
            citation.pageStart < 1 ||
            !Number.isInteger(citation.pageEnd) ||
            citation.pageEnd < citation.pageStart ||
            typeof citation.contextText !== "string" ||
            citation.contextText.length > 40_000 ||
            (citation.caseId !== undefined && !CASE_ID.test(citation.caseId)) ||
            (citation.quote !== undefined && citation.quote.length > 4_000) ||
            (citation.highlightStart !== undefined &&
                (!Number.isInteger(citation.highlightStart) || citation.highlightStart < 0)) ||
            (citation.highlightEnd !== undefined &&
                (!Number.isInteger(citation.highlightEnd) ||
                    citation.highlightEnd < 0 ||
                    citation.highlightEnd > citation.contextText.length)) ||
            (citation.highlightStart !== undefined &&
                citation.highlightEnd !== undefined &&
                citation.highlightEnd < citation.highlightStart)) {
            throw new Error("WORKSPACE_DOCUMENT_CITATION_INVALID");
        }
        return { ...citation };
    });
    const restorations = (input.restorations ?? []).slice(0, 2_000).map((item) => {
        if (!Number.isInteger(item.start) ||
            !Number.isInteger(item.end) ||
            item.start < 0 ||
            item.end < item.start ||
            item.end > input.content.length ||
            typeof item.token !== "string" ||
            !/^\[PII:[A-Z_]+:\d{4}\]$/.test(item.token) ||
            typeof item.kind !== "string" ||
            !/^[A-Z_]{1,32}$/.test(item.kind) ||
            (item.case !== undefined && !/^[A-Z]{2,4}$/.test(item.case)) ||
            typeof item.source !== "string" ||
            item.source.length > 64 ||
            typeof item.confidence !== "number" ||
            !(item.confidence >= 0 && item.confidence <= 1) ||
            typeof item.status !== "string" ||
            item.status.length > 32 ||
            (item.canonical !== undefined &&
                (typeof item.canonical !== "string" || item.canonical.length > 200)) ||
            (item.gender !== undefined && item.gender !== "m1" && item.gender !== "f") ||
            (item.caseMissing !== undefined && typeof item.caseMissing !== "boolean") ||
            (item.agreement !== undefined && (typeof item.agreement !== "string" || item.agreement.length > 200))) {
            throw new Error("WORKSPACE_RESTORATION_INVALID");
        }
        return {
            start: item.start,
            end: item.end,
            token: item.token,
            kind: item.kind,
            ...(item.case ? { case: item.case } : {}),
            source: item.source,
            confidence: item.confidence,
            status: item.status,
            ...(item.canonical ? { canonical: item.canonical } : {}),
            ...(item.gender ? { gender: item.gender } : {}),
            ...(item.caseMissing ? { caseMissing: true } : {}),
            ...(item.agreement ? { agreement: item.agreement } : {})
        };
    });
    const widgets = (input.widgets ?? []).slice(0, 3).map((widget) => {
        if (!widget ||
            typeof widget.title !== "string" ||
            widget.title.length > 200 ||
            (widget.kind !== "html" && widget.kind !== "jsx") ||
            typeof widget.code !== "string" ||
            !widget.code.trim() ||
            widget.code.length > 300_000 ||
            (widget.source !== undefined && (typeof widget.source !== "string" || widget.source.length > 300))) {
            throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
        }
        return {
            title: widget.title,
            kind: widget.kind,
            code: widget.code,
            ...(widget.source ? { source: widget.source } : {})
        };
    });
    const generated = input.generatedDocument;
    if (generated !== undefined &&
        (typeof generated !== "object" ||
            generated === null ||
            !ARTIFACT_ID.test(String(generated.artifactId)) ||
            typeof generated.filename !== "string" ||
            !generated.filename.trim() ||
            generated.filename.length > 200 ||
            !["docx", "odt"].includes(generated.format) ||
            typeof generated.tokenized !== "boolean" ||
            (generated.stage !== undefined && !["DRAFT", "FINAL"].includes(generated.stage)))) {
        throw new Error("WORKSPACE_GENERATED_DOCUMENT_INVALID");
    }
    const evidence = plainRecords(input.evidence, 300, 600_000);
    const auxiliarySources = plainRecords(input.auxiliarySources, 100, 300_000);
    const mandatoryPath = plainRecords(input.mandatoryPath === undefined ? undefined : [input.mandatoryPath], 1, 200_000)?.[0];
    const next = input.pipelineNext;
    const validChoice = (choice) => {
        const item = choice;
        const steps = item?.steps;
        const validSteps = steps === undefined ||
            (typeof steps === "object" && steps !== null &&
                Number.isInteger(steps.done) && Number.isInteger(steps.total) && steps.total <= 100 &&
                Array.isArray(steps.open) && steps.open.length <= 100 && steps.open.every((value) => typeof value === "string" && value.length <= 100) &&
                Array.isArray(steps.skipped) && steps.skipped.length <= 100 &&
                steps.skipped.every((entry) => typeof entry?.checkpoint === "string" && entry.checkpoint.length <= 100 && (entry.reason === undefined || (typeof entry.reason === "string" && entry.reason.length <= 300))));
        return (typeof item === "object" && item !== null &&
            typeof item.skill === "string" && item.skill.length <= 200 &&
            (item.kind === "DOCUMENT" || item.kind === "ANALYSIS" || item.kind === "CONTINUE") &&
            (item.own === undefined || item.own === true) &&
            (item.partial === undefined || item.partial === true) &&
            (item.longDocumentId === undefined || (typeof item.longDocumentId === "string" && /^[0-9a-f-]{36}$/u.test(item.longDocumentId))) &&
            validSteps &&
            typeof item.reason === "string" && item.reason.length <= 2_000);
    };
    if (next !== undefined &&
        (typeof next !== "object" || next === null ||
            typeof next.skill !== "string" || next.skill.length > 200 ||
            typeof next.reason !== "string" || next.reason.length > 2_000 ||
            (next.choices !== undefined && (!Array.isArray(next.choices) || next.choices.length > 5 || !next.choices.every(validChoice))))) {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    const coverage = input.documentCoverage;
    if (coverage !== undefined &&
        (!Array.isArray(coverage) ||
            coverage.length > 50 ||
            !coverage.every((entry) => typeof entry === "object" && entry !== null &&
                /^doc_[a-f0-9]{24}$/.test(String(entry.documentId)) &&
                (entry.title === undefined || (typeof entry.title === "string" && entry.title.length <= 300)) &&
                Number.isInteger(entry.totalPages) && entry.totalPages >= 1 && entry.totalPages <= 100_000 &&
                (entry.status === "FULL" || entry.status === "PARTIAL") &&
                Array.isArray(entry.pages) && entry.pages.length <= 500 &&
                entry.pages.every((range) => Array.isArray(range) && range.length === 2 && range.every((page) => Number.isInteger(page) && page >= 1))))) {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    const register = input.documentRegister;
    if (register !== undefined &&
        (!Array.isArray(register) ||
            register.length > 60 ||
            !register.every((entry) => typeof entry === "object" && entry !== null &&
                /^D\d{2,3}$/u.test(String(entry.id)) &&
                /^doc_[a-f0-9]{24}$/.test(String(entry.documentId)) &&
                typeof entry.label === "string" && entry.label.length <= 300 &&
                typeof entry.kind === "string" && entry.kind.length <= 80 &&
                ["READ", "NO_FACTS", "GAP", "UNREAD"].includes(entry.state) &&
                Number.isInteger(entry.parts) && entry.parts >= 0 && entry.parts <= 10_000 &&
                Number.isInteger(entry.facts) && entry.facts >= 0 && entry.facts <= 100_000 &&
                (entry.reasons === undefined || (Array.isArray(entry.reasons) && entry.reasons.length <= 3 && entry.reasons.every((reason) => typeof reason === "string" && reason.length <= 500)))))) {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    if (input.documentAnalysis !== undefined && typeof input.documentAnalysis !== "boolean") {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    if (input.answerDocument !== undefined &&
        (typeof input.answerDocument !== "object" || typeof input.answerDocument?.sessionId !== "string" || input.answerDocument.sessionId.length > 200)) {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    if (input.corrections !== undefined && !validAnswerCorrections(input.corrections)) {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    const { restorations: _dropped, generatedDocument: _generated, evidence: _evidence, auxiliarySources: _auxiliary, mandatoryPath: _path, pipelineNext: _next, documentCoverage: _coverage, documentRegister: _register, documentAnalysis: _analysis, answerDocument: _answerDocument, corrections: _corrections, ...rest } = input;
    return {
        ...rest,
        ...(coverage?.length
            ? {
                documentCoverage: coverage.map((entry) => ({
                    documentId: entry.documentId,
                    ...(entry.title ? { title: entry.title } : {}),
                    totalPages: entry.totalPages,
                    pages: entry.pages.map(([start, end]) => [start, end]),
                    status: entry.status
                }))
            }
            : {}),
        ...(register?.length
            ? {
                documentRegister: register.map((entry) => ({
                    id: entry.id,
                    documentId: entry.documentId,
                    label: entry.label,
                    kind: entry.kind,
                    state: entry.state,
                    parts: entry.parts,
                    facts: entry.facts,
                    ...(entry.reasons?.length ? { reasons: [...entry.reasons] } : {})
                }))
            }
            : {}),
        ...(input.documentAnalysis ? { documentAnalysis: true } : {}),
        ...(input.answerDocument ? { answerDocument: { sessionId: input.answerDocument.sessionId } } : {}),
        ...(input.corrections?.length
            ? { corrections: input.corrections.map((item) => ({ round: item.round, findings: [...item.findings], removed: [...item.removed] })) }
            : {}),
        ...(evidence?.length ? { evidence } : {}),
        ...(auxiliarySources?.length ? { auxiliarySources } : {}),
        ...(mandatoryPath ? { mandatoryPath } : {}),
        ...(next
            ? {
                pipelineNext: {
                    skill: next.skill,
                    reason: next.reason,
                    ...(next.choices?.length
                        ? {
                            choices: next.choices.map((choice) => ({
                                skill: choice.skill,
                                kind: choice.kind,
                                reason: choice.reason,
                                ...(choice.own ? { own: true } : {}),
                                ...(choice.steps ? { steps: structuredClone(choice.steps) } : {})
                            }))
                        }
                        : {})
                }
            }
            : {}),
        ...(generated
            ? {
                generatedDocument: {
                    artifactId: generated.artifactId,
                    filename: generated.filename,
                    format: generated.format,
                    tokenized: generated.tokenized,
                    ...(generated.stage ? { stage: generated.stage } : {})
                }
            }
            : {}),
        ...(citations.length > 0 ? { documentCitations: citations } : {}),
        ...(restorations.length > 0 ? { restorations } : {}),
        ...(widgets.length > 0 ? { widgets } : {})
    };
}
// Tablica zwykłych obiektów JSON z limitem liczby i rozmiaru (dane widoku, nie logika).
function plainRecords(value, maxItems, maxBytes) {
    if (value === undefined)
        return undefined;
    if (!Array.isArray(value) ||
        value.length > maxItems ||
        value.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    }
    const json = JSON.stringify(value);
    if (json.length > maxBytes)
        throw new Error("WORKSPACE_THREAD_MESSAGE_INVALID");
    return JSON.parse(json);
}
export class EncryptedCaseWorkspaceStore {
    rootDir;
    maxIndexBytes;
    maxMessages;
    constructor(options = {}) {
        this.rootDir = path.resolve(options.rootDir ?? defaultRootDir());
        this.maxIndexBytes = options.maxIndexBytes ?? 12 * 1024 * 1024;
        this.maxMessages = options.maxMessages ?? 250;
    }
    workspaceFile(caseId) {
        if (!CASE_ID.test(caseId)) {
            throw new Error("INVALID_CASE_ID");
        }
        const target = path.resolve(this.rootDir, "cases", caseId, "secure", "workspace", "index.lmw1");
        const base = path.resolve(this.rootDir, "cases", caseId) + path.sep;
        if (!target.startsWith(base)) {
            throw new Error("CASE_PATH_ESCAPE");
        }
        return target;
    }
    deriveKey(caseDataKey, caseId) {
        if (caseDataKey.byteLength !== 32 || !CASE_ID.test(caseId)) {
            throw new Error("INVALID_CASE_DATA_KEY");
        }
        return Buffer.from(hkdfSync("sha256", caseDataKey, Buffer.from(caseId, "utf8"), Buffer.from("lex/case-workspace-index/v1", "utf8"), 32));
    }
    empty(caseId) {
        return {
            schemaVersion: 1,
            caseId,
            updatedAt: new Date().toISOString(),
            folders: [],
            itemLocations: {},
            thread: { messages: [] },
            workflows: {}
        };
    }
    validateIndex(index, caseId) {
        if (index.schemaVersion !== 1 ||
            index.caseId !== caseId ||
            !Array.isArray(index.folders) ||
            !index.itemLocations ||
            typeof index.itemLocations !== "object" ||
            !Array.isArray(index.thread?.messages)) {
            throw new Error("WORKSPACE_INDEX_INVALID");
        }
        const folders = new Set();
        for (const folder of index.folders) {
            if (!FOLDER_ID.test(folder.folderId) ||
                folders.has(folder.folderId) ||
                (folder.parentId !== null && !FOLDER_ID.test(folder.parentId))) {
                throw new Error("WORKSPACE_INDEX_INVALID");
            }
            cleanFolderName(folder.name);
            folders.add(folder.folderId);
        }
        for (const folder of index.folders) {
            if (folder.parentId !== null && !folders.has(folder.parentId)) {
                throw new Error("WORKSPACE_INDEX_INVALID");
            }
        }
        for (const [itemId, folderId] of Object.entries(index.itemLocations)) {
            if (!ITEM_ID.test(itemId) ||
                (folderId !== null && !folders.has(folderId))) {
                throw new Error("WORKSPACE_INDEX_INVALID");
            }
        }
        if (index.thread.messages.length > this.maxMessages) {
            throw new Error("WORKSPACE_INDEX_INVALID");
        }
        index.thread.messages.forEach(safeMessage);
        if (index.workflows !== undefined) {
            if (!index.workflows ||
                typeof index.workflows !== "object" ||
                Array.isArray(index.workflows)) {
                throw new Error("WORKSPACE_INDEX_INVALID");
            }
            if (index.workflows.processPleading) {
                const workflow = validateProcessPleadingState(index.workflows.processPleading);
                if (workflow.caseId !== caseId) {
                    throw new Error("WORKSPACE_INDEX_INVALID");
                }
            }
            if (index.workflows.processPleadingDraft) {
                const draft = validateProcessPleadingDraft(index.workflows.processPleadingDraft);
                if (draft.caseId !== caseId) {
                    throw new Error("WORKSPACE_INDEX_INVALID");
                }
            }
            if (index.workflows.courtAnalysis) {
                const workflow = validateCourtAnalysisState(index.workflows.courtAnalysis);
                if (workflow.caseId !== caseId) {
                    throw new Error("WORKSPACE_INDEX_INVALID");
                }
            }
            if (index.workflows.chronology) {
                const workflow = validateChronologyState(index.workflows.chronology);
                if (workflow.caseId !== caseId) {
                    throw new Error("WORKSPACE_INDEX_INVALID");
                }
            }
            if (index.workflows.contractAnalysis) {
                const workflow = validateContractAnalysisState(index.workflows.contractAnalysis);
                if (workflow.caseId !== caseId) {
                    throw new Error("WORKSPACE_INDEX_INVALID");
                }
            }
            if (index.workflows.orderedCase) {
                if (typeof index.workflows
                    .orderedCase !== "object" ||
                    Array.isArray(index.workflows
                        .orderedCase)) {
                    throw new Error("WORKSPACE_INDEX_INVALID");
                }
                for (const [workflowId, rawState] of Object.entries(index.workflows
                    .orderedCase)) {
                    if (!rawState)
                        continue;
                    if (![
                        "EVIDENCE_ANALYSIS_V1",
                        "WITNESS_QUESTIONING_V1"
                    ].includes(workflowId)) {
                        throw new Error("WORKSPACE_INDEX_INVALID");
                    }
                    const workflow = validateOrderedCaseWorkflowState(rawState);
                    if (workflow.caseId !==
                        caseId ||
                        workflow.workflowId !==
                            workflowId) {
                        throw new Error("WORKSPACE_INDEX_INVALID");
                    }
                }
            }
        }
    }
    async read(caseId, caseDataKey, keyVersion) {
        const target = this.workspaceFile(caseId);
        let encoded;
        try {
            encoded = await readFile(target, "utf8");
        }
        catch (error) {
            if (error instanceof Error && "code" in error && error.code === "ENOENT") {
                return this.empty(caseId);
            }
            throw error;
        }
        if (Buffer.byteLength(encoded, "utf8") > this.maxIndexBytes * 2) {
            throw new Error("WORKSPACE_INDEX_TOO_LARGE");
        }
        const envelope = JSON.parse(encoded);
        if (envelope.schemaVersion !== 1 ||
            envelope.keyVersion !== keyVersion ||
            typeof envelope.nonce !== "string" ||
            typeof envelope.tag !== "string" ||
            typeof envelope.ciphertext !== "string") {
            throw new Error("WORKSPACE_ENVELOPE_INVALID");
        }
        const nonce = Buffer.from(envelope.nonce, "base64url");
        const tag = Buffer.from(envelope.tag, "base64url");
        const ciphertext = Buffer.from(envelope.ciphertext, "base64url");
        if (nonce.length !== 12 || tag.length !== 16 || ciphertext.length > this.maxIndexBytes) {
            throw new Error("WORKSPACE_ENVELOPE_INVALID");
        }
        const key = this.deriveKey(caseDataKey, caseId);
        try {
            const decipher = createDecipheriv("aes-256-gcm", key, nonce);
            decipher.setAAD(Buffer.from(`LMW1:${caseId}:${keyVersion}`, "utf8"));
            decipher.setAuthTag(tag);
            const plain = Buffer.concat([
                decipher.update(ciphertext),
                decipher.final()
            ]);
            if (plain.length > this.maxIndexBytes) {
                plain.fill(0);
                throw new Error("WORKSPACE_INDEX_TOO_LARGE");
            }
            try {
                const index = JSON.parse(plain.toString("utf8"));
                this.validateIndex(index, caseId);
                return index;
            }
            finally {
                plain.fill(0);
            }
        }
        catch (error) {
            if (error instanceof Error &&
                ["WORKSPACE_INDEX_INVALID", "WORKSPACE_INDEX_TOO_LARGE"].includes(error.message)) {
                throw error;
            }
            throw new Error("WORKSPACE_DECRYPT_FAILED");
        }
        finally {
            key.fill(0);
            nonce.fill(0);
            tag.fill(0);
            ciphertext.fill(0);
        }
    }
    async write(index, caseDataKey, keyVersion) {
        this.validateIndex(index, index.caseId);
        index.updatedAt = new Date().toISOString();
        const plain = Buffer.from(JSON.stringify(index), "utf8");
        if (plain.length > this.maxIndexBytes) {
            plain.fill(0);
            throw new Error("WORKSPACE_INDEX_TOO_LARGE");
        }
        const nonce = randomBytes(12);
        const key = this.deriveKey(caseDataKey, index.caseId);
        try {
            const cipher = createCipheriv("aes-256-gcm", key, nonce);
            cipher.setAAD(Buffer.from(`LMW1:${index.caseId}:${keyVersion}`, "utf8"));
            const ciphertext = Buffer.concat([
                cipher.update(plain),
                cipher.final()
            ]);
            const envelope = {
                schemaVersion: 1,
                keyVersion,
                nonce: nonce.toString("base64url"),
                tag: cipher.getAuthTag().toString("base64url"),
                ciphertext: ciphertext.toString("base64url")
            };
            const target = this.workspaceFile(index.caseId);
            await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
            const partial = target + ".partial";
            await rm(partial, { force: true });
            await writeFile(partial, JSON.stringify(envelope), {
                encoding: "utf8",
                flag: "wx",
                mode: 0o600
            });
            await rename(partial, target);
            ciphertext.fill(0);
        }
        finally {
            plain.fill(0);
            nonce.fill(0);
            key.fill(0);
        }
    }
    async listWorkspace(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const validItems = new Set(args.itemIds.filter((item) => ITEM_ID.test(item)));
        let changed = false;
        for (const itemId of validItems) {
            if (!(itemId in index.itemLocations)) {
                index.itemLocations[itemId] = null;
                changed = true;
            }
        }
        for (const itemId of Object.keys(index.itemLocations)) {
            if (!validItems.has(itemId)) {
                delete index.itemLocations[itemId];
                changed = true;
            }
        }
        if (changed) {
            await this.write(index, args.caseDataKey, args.keyVersion);
        }
        return index;
    }
    async createFolder(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const parentId = args.parentId ?? null;
        if (parentId !== null && !index.folders.some((item) => item.folderId === parentId)) {
            throw new Error("WORKSPACE_PARENT_FOLDER_NOT_FOUND");
        }
        const folder = {
            folderId: "folder_" + randomBytes(16).toString("hex"),
            parentId,
            name: cleanFolderName(args.name),
            createdAt: new Date().toISOString()
        };
        index.folders.push(folder);
        await this.write(index, args.caseDataKey, args.keyVersion);
        return folder;
    }
    async setFolderChatDefault(args) {
        if (!FOLDER_ID.test(args.folderId)) {
            throw new Error("WORKSPACE_FOLDER_ID_INVALID");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const folder = index.folders.find((item) => item.folderId === args.folderId);
        if (!folder)
            throw new Error("WORKSPACE_FOLDER_NOT_FOUND");
        if (args.chatDefault)
            folder.chatDefault = true;
        else
            delete folder.chatDefault;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return folder;
    }
    async setFolderPurpose(args) {
        if (!FOLDER_ID.test(args.folderId)) {
            throw new Error("WORKSPACE_FOLDER_ID_INVALID");
        }
        if (args.purpose !== null && !WORKSPACE_FOLDER_PURPOSES.includes(args.purpose)) {
            throw new Error("WORKSPACE_FOLDER_PURPOSE_INVALID");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const folder = index.folders.find((item) => item.folderId === args.folderId);
        if (!folder)
            throw new Error("WORKSPACE_FOLDER_NOT_FOUND");
        if (args.purpose)
            folder.purpose = args.purpose;
        else
            delete folder.purpose;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return folder;
    }
    /** The index as stored (folders, item locations), without reconciling items. */
    async readIndex(args) {
        return await this.read(args.caseId, args.caseDataKey, args.keyVersion);
    }
    async deleteFolder(args) {
        if (!FOLDER_ID.test(args.folderId)) {
            throw new Error("WORKSPACE_FOLDER_ID_INVALID");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        if (!index.folders.some((item) => item.folderId === args.folderId)) {
            throw new Error("WORKSPACE_FOLDER_NOT_FOUND");
        }
        if (index.folders.some((item) => item.parentId === args.folderId) ||
            Object.values(index.itemLocations).some((folderId) => folderId === args.folderId)) {
            throw new Error("WORKSPACE_FOLDER_NOT_EMPTY");
        }
        index.folders = index.folders.filter((item) => item.folderId !== args.folderId);
        await this.write(index, args.caseDataKey, args.keyVersion);
    }
    async moveItem(args) {
        if (!ITEM_ID.test(args.itemId) || !args.knownItemIds.includes(args.itemId)) {
            throw new Error("WORKSPACE_ITEM_NOT_FOUND");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        if (args.folderId !== null &&
            !index.folders.some((item) => item.folderId === args.folderId)) {
            throw new Error("WORKSPACE_FOLDER_NOT_FOUND");
        }
        index.itemLocations[args.itemId] = args.folderId;
        await this.write(index, args.caseDataKey, args.keyVersion);
    }
    async forgetItem(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        if (args.itemId in index.itemLocations) {
            delete index.itemLocations[args.itemId];
            await this.write(index, args.caseDataKey, args.keyVersion);
        }
    }
    async loadThread(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        return index.thread.messages.map((item) => ({
            ...item,
            ...(item.documentCitations
                ? { documentCitations: item.documentCitations.map((citation) => ({ ...citation })) }
                : {}),
            ...(item.restorations
                ? { restorations: item.restorations.map((restoration) => ({ ...restoration })) }
                : {}),
            ...(item.widgets ? { widgets: item.widgets.map((widget) => ({ ...widget })) } : {}),
            ...(item.evidence ? { evidence: structuredClone(item.evidence) } : {}),
            ...(item.auxiliarySources ? { auxiliarySources: structuredClone(item.auxiliarySources) } : {}),
            ...(item.mandatoryPath ? { mandatoryPath: structuredClone(item.mandatoryPath) } : {}),
            ...(item.pipelineNext ? { pipelineNext: structuredClone(item.pipelineNext) } : {}),
            ...(item.documentCoverage ? { documentCoverage: structuredClone(item.documentCoverage) } : {}),
            ...(item.documentRegister ? { documentRegister: structuredClone(item.documentRegister) } : {}),
            ...(item.documentAnalysis ? { documentAnalysis: true } : {}),
            ...(item.answerDocument ? { answerDocument: { sessionId: item.answerDocument.sessionId } } : {}),
            ...(item.corrections ? { corrections: structuredClone(item.corrections) } : {})
        }));
    }
    async appendThreadMessage(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const message = safeMessage(args.message);
        const existing = index.thread.messages.findIndex((item) => item.messageId === message.messageId);
        if (existing >= 0) {
            // A corrected message keeps its place in the thread.
            index.thread.messages[existing] = message;
        }
        else {
            index.thread.messages = [...index.thread.messages, message].slice(-this.maxMessages);
        }
        await this.write(index, args.caseDataKey, args.keyVersion);
        return message;
    }
    async getProcessPleadingState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const state = index.workflows?.processPleading;
        return state
            ? validateProcessPleadingState(state)
            : null;
    }
    async saveProcessPleadingState(args) {
        const state = validateProcessPleadingState(args.state);
        if (state.caseId !== args.caseId) {
            throw new Error("PROCESS_PLEADING_CASE_ID_MISMATCH");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const current = index.workflows?.processPleading;
        if (args.expectedRevision !==
            undefined &&
            (!current ||
                current.revision !==
                    args.expectedRevision)) {
            throw new Error("PROCESS_PLEADING_STATE_CONFLICT");
        }
        index.workflows ??= {};
        index.workflows.processPleading =
            state;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return validateProcessPleadingState(state);
    }
    async clearProcessPleadingState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const workflows = index.workflows;
        const current = workflows?.processPleading;
        if (!workflows || !current) {
            return false;
        }
        if (args.expectedRevision !==
            undefined &&
            current.revision !==
                args.expectedRevision) {
            throw new Error("PROCESS_PLEADING_STATE_CONFLICT");
        }
        delete workflows.processPleading;
        // A new pipeline starts without the previous pleading's text.
        delete workflows.processPleadingDraft;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return true;
    }
    async getProcessPleadingDraft(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const draft = index.workflows?.processPleadingDraft;
        return draft ? validateProcessPleadingDraft(draft) : null;
    }
    async saveProcessPleadingDraft(args) {
        const draft = validateProcessPleadingDraft(args.draft);
        if (draft.caseId !== args.caseId)
            throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        if ((index.workflows?.processPleadingDraft?.revision ?? 0) !== args.expectedRevision) {
            throw new Error("PROCESS_PLEADING_DRAFT_CONFLICT");
        }
        index.workflows ??= {};
        index.workflows.processPleadingDraft = draft;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return validateProcessPleadingDraft(draft);
    }
    async getCourtAnalysisState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const state = index.workflows?.courtAnalysis;
        return state
            ? validateCourtAnalysisState(state)
            : null;
    }
    async saveCourtAnalysisState(args) {
        const state = validateCourtAnalysisState(args.state);
        if (state.caseId !==
            args.caseId) {
            throw new Error("COURT_ANALYSIS_CASE_ID_MISMATCH");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const current = index.workflows?.courtAnalysis;
        if (args.expectedRevision !==
            undefined &&
            (!current ||
                current.revision !==
                    args.expectedRevision)) {
            throw new Error("COURT_ANALYSIS_STATE_CONFLICT");
        }
        index.workflows ??= {};
        index.workflows.courtAnalysis =
            state;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return validateCourtAnalysisState(state);
    }
    async clearCourtAnalysisState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const workflows = index.workflows;
        const current = workflows?.courtAnalysis;
        if (!workflows || !current) {
            return false;
        }
        if (args.expectedRevision !==
            undefined &&
            current.revision !==
                args.expectedRevision) {
            throw new Error("COURT_ANALYSIS_STATE_CONFLICT");
        }
        delete workflows.courtAnalysis;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return true;
    }
    async getCaseMemory(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const evidence = validThreadEvidence(index.memory?.evidence);
        const summary = validThreadSummary(index.memory?.summary);
        const chronology = validCaseChronology(index.memory?.chronology);
        const overview = validCaseOverview(index.memory?.overview);
        const work = validCaseWork(index.memory?.work);
        const longDocument = validLongDocument(index.memory?.longDocument);
        const court = validCaseCourt(index.memory?.court);
        const answerDocument = validAnswerDocument(index.memory?.answerDocument);
        const factMatrices = validFactMatrices(index.memory?.factMatrices);
        const register = validCaseRegister(index.memory?.register);
        return {
            ...(factMatrices ? { factMatrices } : {}),
            ...(register ? { register } : {}),
            ...(court ? { court } : {}),
            ...(answerDocument ? { answerDocument } : {}),
            ...(work?.length ? { work } : {}),
            ...(longDocument ? { longDocument } : {}),
            ...(evidence ? { evidence } : {}),
            ...(summary ? { summary } : {}),
            ...(chronology ? { chronology } : {}),
            ...(overview ? { overview } : {}),
            threadMessages: index.thread.messages.map((message) => ({ ...message }))
        };
    }
    /** Replaces the given parts of the memory; null removes a part. */
    async saveCaseMemory(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const memory = { ...(index.memory ?? {}) };
        if (args.register !== undefined) {
            const register = args.register === null ? null : validCaseRegister(args.register);
            if (args.register !== null && !register)
                throw new Error("CASE_MEMORY_REGISTER_INVALID");
            if (register)
                memory.register = register;
            else
                delete memory.register;
        }
        if (args.factMatrix !== undefined) {
            const merged = args.factMatrix === null
                ? undefined
                : validFactMatrices({ ...(memory.factMatrices ?? {}), [args.factMatrix.key]: { at: new Date().toISOString(), value: args.factMatrix.value } });
            if (merged)
                memory.factMatrices = merged;
            else
                delete memory.factMatrices;
        }
        if (args.evidence !== undefined) {
            const evidence = args.evidence === null ? null : validThreadEvidence(args.evidence);
            if (args.evidence !== null && !evidence)
                throw new Error("CASE_MEMORY_EVIDENCE_INVALID");
            if (evidence)
                memory.evidence = evidence;
            else
                delete memory.evidence;
        }
        if (args.summary !== undefined) {
            const summary = args.summary === null ? null : validThreadSummary(args.summary);
            if (args.summary !== null && !summary)
                throw new Error("CASE_MEMORY_SUMMARY_INVALID");
            if (summary)
                memory.summary = summary;
            else
                delete memory.summary;
        }
        if (args.chronology !== undefined) {
            const chronology = args.chronology === null ? null : validCaseChronology(args.chronology);
            if (args.chronology !== null && !chronology)
                throw new Error("CASE_MEMORY_CHRONOLOGY_INVALID");
            if (chronology)
                memory.chronology = chronology;
            else
                delete memory.chronology;
        }
        if (args.overview !== undefined) {
            const overview = args.overview === null ? null : validCaseOverview(args.overview);
            if (args.overview !== null && !overview)
                throw new Error("CASE_MEMORY_OVERVIEW_INVALID");
            if (overview)
                memory.overview = overview;
            else
                delete memory.overview;
        }
        if (args.work !== undefined) {
            const work = args.work === null ? null : validCaseWork(args.work);
            if (args.work !== null && !work)
                throw new Error("CASE_MEMORY_WORK_INVALID");
            if (work?.length)
                memory.work = work;
            else
                delete memory.work;
        }
        if (args.longDocument !== undefined) {
            const longDocument = args.longDocument === null ? null : validLongDocument(args.longDocument);
            if (args.longDocument !== null && !longDocument)
                throw new Error("CASE_MEMORY_LONG_DOCUMENT_INVALID");
            if (longDocument)
                memory.longDocument = longDocument;
            else
                delete memory.longDocument;
        }
        if (args.court !== undefined) {
            const court = args.court === null ? null : validCaseCourt(args.court);
            if (args.court !== null && !court)
                throw new Error("CASE_MEMORY_COURT_INVALID");
            if (court)
                memory.court = court;
            else
                delete memory.court;
        }
        if (args.answerDocument !== undefined) {
            const answerDocument = args.answerDocument === null ? null : validAnswerDocument(args.answerDocument);
            if (args.answerDocument !== null && !answerDocument)
                throw new Error("CASE_MEMORY_ANSWER_DOCUMENT_INVALID");
            if (answerDocument)
                memory.answerDocument = answerDocument;
            else
                delete memory.answerDocument;
        }
        index.memory = memory;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return memory;
    }
    async getChronologyState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const state = index.workflows?.chronology;
        return state
            ? validateChronologyState(state)
            : null;
    }
    async saveChronologyState(args) {
        const state = validateChronologyState(args.state);
        if (state.caseId !== args.caseId) {
            throw new Error("CHRONOLOGY_CASE_ID_MISMATCH");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const current = index.workflows?.chronology;
        if (args.expectedRevision !== undefined &&
            (!current ||
                current.revision !==
                    args.expectedRevision)) {
            throw new Error("CHRONOLOGY_STATE_CONFLICT");
        }
        index.workflows ??= {};
        index.workflows.chronology =
            state;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return validateChronologyState(state);
    }
    async clearChronologyState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const workflows = index.workflows;
        const current = workflows?.chronology;
        if (!workflows || !current) {
            return false;
        }
        if (args.expectedRevision !== undefined &&
            current.revision !==
                args.expectedRevision) {
            throw new Error("CHRONOLOGY_STATE_CONFLICT");
        }
        delete workflows.chronology;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return true;
    }
    async getContractAnalysisState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const state = index.workflows?.contractAnalysis;
        return state
            ? validateContractAnalysisState(state)
            : null;
    }
    async saveContractAnalysisState(args) {
        const state = validateContractAnalysisState(args.state);
        if (state.caseId !==
            args.caseId) {
            throw new Error("CONTRACT_CASE_ID_MISMATCH");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const current = index.workflows
            ?.contractAnalysis;
        if (args.expectedRevision !==
            undefined &&
            (!current ||
                current.revision !==
                    args.expectedRevision)) {
            throw new Error("CONTRACT_STATE_CONFLICT");
        }
        index.workflows ??= {};
        index.workflows.contractAnalysis =
            state;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return validateContractAnalysisState(state);
    }
    async clearContractAnalysisState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const workflows = index.workflows;
        const current = workflows?.contractAnalysis;
        if (!workflows ||
            !current) {
            return false;
        }
        if (args.expectedRevision !==
            undefined &&
            current.revision !==
                args.expectedRevision) {
            throw new Error("CONTRACT_STATE_CONFLICT");
        }
        delete workflows
            .contractAnalysis;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return true;
    }
    async getOrderedCaseWorkflowState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const state = index.workflows
            ?.orderedCase?.[args.workflowId];
        return state
            ? validateOrderedCaseWorkflowState(state)
            : null;
    }
    async saveOrderedCaseWorkflowState(args) {
        const state = validateOrderedCaseWorkflowState(args.state);
        if (state.caseId !== args.caseId ||
            state.workflowId !==
                args.workflowId) {
            throw new Error("ORDERED_WORKFLOW_CASE_OR_ID_MISMATCH");
        }
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const current = index.workflows
            ?.orderedCase?.[args.workflowId];
        if (args.expectedRevision !==
            undefined &&
            (!current ||
                current.revision !==
                    args.expectedRevision)) {
            throw new Error("ORDERED_WORKFLOW_STATE_CONFLICT");
        }
        index.workflows ??= {};
        index.workflows.orderedCase ??= {};
        index.workflows
            .orderedCase[args.workflowId] = state;
        await this.write(index, args.caseDataKey, args.keyVersion);
        return validateOrderedCaseWorkflowState(state);
    }
    async clearOrderedCaseWorkflowState(args) {
        const index = await this.read(args.caseId, args.caseDataKey, args.keyVersion);
        const workflows = index.workflows
            ?.orderedCase;
        const current = workflows?.[args.workflowId];
        if (!workflows || !current) {
            return false;
        }
        if (args.expectedRevision !==
            undefined &&
            current.revision !==
                args.expectedRevision) {
            throw new Error("ORDERED_WORKFLOW_STATE_CONFLICT");
        }
        delete workflows[args.workflowId];
        await this.write(index, args.caseDataKey, args.keyVersion);
        return true;
    }
    async rekeyCaseWorkspace(args) {
        const target = this.workspaceFile(args.caseId);
        try {
            await readFile(target);
        }
        catch (error) {
            if (error instanceof Error && "code" in error && error.code === "ENOENT") {
                return false;
            }
            throw error;
        }
        const index = await this.read(args.caseId, args.oldCaseDataKey, args.oldKeyVersion);
        await this.write(index, args.newCaseDataKey, args.newKeyVersion);
        return true;
    }
}
