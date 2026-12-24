"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const { Result } = require("../shared/result.js");

const CONTENT_GENERATION_MODULE_CAPABILITIES = Object.freeze({
  BATCH_QUEUE: "content-generation.batch-ingest-queue",
  INDUSTRY_DOCUMENT_PORT: "content-generation.industry-document-port",
  INGEST_PORT: "content-generation.ingest-port",
  MEETING_PREP_PORT: "content-generation.meeting-prep-port",
  MEETING_SUM_PORT: "content-generation.meeting-sum-port",
  PRESENTATION_PORT: "content-generation.presentation-port",
  SERVICE: "content-generation.service"
});

function createContentGenerationModule() {
  const capability = CONTENT_GENERATION_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "content-generation",
    version: "1",
    requires: [capability.BATCH_QUEUE],
    optional: [
      capability.INGEST_PORT,
      capability.INDUSTRY_DOCUMENT_PORT,
      capability.MEETING_PREP_PORT,
      capability.MEETING_SUM_PORT,
      capability.PRESENTATION_PORT
    ],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "command", name: "content-generation.batch.submit", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.ingest-materials", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.company-research", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.industry-paper.create", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.industry-paper.retry", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.industry-paper.prepare", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.industry-paper.read", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.industry-paper.readiness", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.industry-prospectus.create", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.industry-prospectus.retry", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.industry-prospectus.prepare", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.industry-prospectus.read", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.meeting-prep.parse-request", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.meeting-prep.generate", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.meeting-prep.read", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.meeting-prep.list-by-company", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.meeting-prep.render-pdf", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.meeting-sum.generate", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.meeting-sum.read", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.meeting-sum.read-by-request-id", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.meeting-sum.versions", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.meeting-sum.render-pdf", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.entry-presentation.ensure", version: 1, role: "handles" },
      { kind: "command", name: "content-generation.entry-presentation.invalidate", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.entry-presentation.status", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.entry-presentation.download", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.batch.status", version: 1, role: "handles" },
      { kind: "query", name: "content-generation.batch.recent", version: 1, role: "handles" },
      { kind: "worker", name: "content-generation.batch-ingest", version: 1, role: "runs" }
    ],
    create: (context) => {
      const queue = assertBatchQueue(context[capability.BATCH_QUEUE]);
      const ingestPort = capability.INGEST_PORT in context
        ? assertIngestPort(context[capability.INGEST_PORT])
        : null;
      const industryDocumentPort = capability.INDUSTRY_DOCUMENT_PORT in context
        ? assertIndustryDocumentPort(context[capability.INDUSTRY_DOCUMENT_PORT])
        : null;
      const meetingPrepPort = capability.MEETING_PREP_PORT in context
        ? assertMeetingPrepPort(context[capability.MEETING_PREP_PORT])
        : null;
      const meetingSumPort = capability.MEETING_SUM_PORT in context
        ? assertMeetingSumPort(context[capability.MEETING_SUM_PORT])
        : null;
      const presentationPort = capability.PRESENTATION_PORT in context
        ? assertPresentationPort(context[capability.PRESENTATION_PORT])
        : null;
      const workerLifecycle = typeof queue.start === "function" && typeof queue.stop === "function";
      const service = Object.freeze({
        submitBatch: (message) => queue.submitBatch(message),
        ingestMaterials: (message, executionContext) => ingestPort
          ? ingestPort.ingestMaterials(message, executionContext)
          : Result.fail("内容入库能力未启用", { unavailable: true }),
        researchCompany: (message) => ingestPort
          ? ingestPort.researchCompany(message)
          : Result.fail("公司研究能力未启用", { unavailable: true }),
        createIndustryPaper: (message, executionContext) => invokeIndustryDocument(
          industryDocumentPort, "createPaperAnalysis", [message, executionContext]
        ),
        retryIndustryPaper: (message = {}, executionContext) => invokeIndustryDocument(
          industryDocumentPort, "retryPaperAnalysis", [message.paperId, message.payload, executionContext]
        ),
        prepareIndustryPaper: (message) => invokeIndustryDocument(
          industryDocumentPort, "preparePaperPayload", [message]
        ),
        readIndustryPaper: (message = {}) => invokeIndustryDocument(
          industryDocumentPort, "readPaper", [message.paperId]
        ),
        isIndustryPaperReady: () => industryDocumentPort
          ? industryDocumentPort.isPaperAnalysisReady()
          : false,
        createIndustryProspectus: (message, executionContext) => invokeIndustryDocument(
          industryDocumentPort, "createProspectusAnalysis", [message, executionContext]
        ),
        retryIndustryProspectus: (message = {}, executionContext) => invokeIndustryDocument(
          industryDocumentPort, "retryProspectusAnalysis",
          [message.prospectusId, message.payload, executionContext]
        ),
        prepareIndustryProspectus: (message) => invokeIndustryDocument(
          industryDocumentPort, "prepareProspectusPayload", [message]
        ),
        readIndustryProspectus: (message = {}) => invokeIndustryDocument(
          industryDocumentPort, "readProspectus", [message.prospectusId]
        ),
        parseMeetingPrepRequest: (message = {}, executionContext) => invokeOptionalPort(
          meetingPrepPort, "parseRequest", [message.text, executionContext], "会前研究指令解析能力未启用"
        ),
        generateMeetingPrep: (message = {}, executionContext) => invokeOptionalPort(
          meetingPrepPort, "generate", [message.request, executionContext], "会前研究生成能力未启用"
        ),
        readMeetingPrep: (message = {}) => invokeOptionalPort(
          meetingPrepPort, "getLatest", [message.briefId], "会前研究读取能力未启用"
        ),
        listMeetingPrepByCompany: (message = {}) => invokeOptionalPort(
          meetingPrepPort, "listByCompany", [message.companyId, message.options], "会前研究列表能力未启用"
        ),
        renderMeetingPrepPdf: (message = {}) => invokeOptionalPort(
          meetingPrepPort, "renderBriefPdf", [message.brief], "会前研究 PDF 能力未启用"
        ),
        generateMeetingSum: (message, executionContext) => invokeOptionalPort(
          meetingSumPort, "generate", [message, executionContext], "会议纪要生成能力未启用"
        ),
        readMeetingSum: (message = {}) => invokeOptionalPort(
          meetingSumPort, "read", [message.requestId], "会议纪要读取能力未启用"
        ),
        readMeetingSumByRequestId: (message = {}) => invokeOptionalPort(
          meetingSumPort, "readByRequestId", [message.requestId], "会议纪要恢复读取能力未启用"
        ),
        listMeetingSumVersions: (message = {}) => invokeOptionalPort(
          meetingSumPort, "listVersions", [message.requestId, message.options], "会议纪要版本能力未启用"
        ),
        renderMeetingSumPdf: (message = {}) => invokeOptionalPort(
          meetingSumPort, "renderPdf", [message.requestId], "会议纪要 PDF 能力未启用"
        ),
        ensureEntryPresentation: (message = {}) => invokeOptionalPort(
          presentationPort, "ensurePresentation", [message.entryId, message.options], "PPT 生成能力未启用"
        ),
        invalidateEntryPresentation: (message = {}) => invokeOptionalPort(
          presentationPort, "invalidateEntry", [message.entryId, message.reason], "PPT 失效能力未启用"
        ),
        readEntryPresentationStatus: (message = {}) => invokeOptionalPort(
          presentationPort, "readPresentationStatus", [message.entryId], "PPT 状态能力未启用"
        ),
        readEntryPresentationDownload: (message = {}) => invokeOptionalPort(
          presentationPort, "readPresentationDownload", [message.entryId], "PPT 下载能力未启用"
        ),
        getBatchStatus: (message = {}) => queue.getBatchStatus(message.batchId),
        listRecentBatches: (message = {}) => queue.listRecentBatches(message.limit),
        ...(workerLifecycle ? {
          startBatchWorker: () => queue.start(),
          stopBatchWorker: () => queue.stop()
        } : {})
      });
      return {
        capabilities: { [capability.SERVICE]: service },
        contractHandlers: [
          { kind: "command", name: "content-generation.batch.submit", version: 1, handler: service.submitBatch },
          { kind: "command", name: "content-generation.ingest-materials", version: 1, handler: service.ingestMaterials },
          { kind: "command", name: "content-generation.company-research", version: 1, handler: service.researchCompany },
          { kind: "command", name: "content-generation.industry-paper.create", version: 1, handler: service.createIndustryPaper },
          { kind: "command", name: "content-generation.industry-paper.retry", version: 1, handler: service.retryIndustryPaper },
          { kind: "command", name: "content-generation.industry-paper.prepare", version: 1, handler: service.prepareIndustryPaper },
          { kind: "query", name: "content-generation.industry-paper.read", version: 1, handler: service.readIndustryPaper },
          { kind: "query", name: "content-generation.industry-paper.readiness", version: 1, handler: service.isIndustryPaperReady },
          { kind: "command", name: "content-generation.industry-prospectus.create", version: 1, handler: service.createIndustryProspectus },
          { kind: "command", name: "content-generation.industry-prospectus.retry", version: 1, handler: service.retryIndustryProspectus },
          { kind: "command", name: "content-generation.industry-prospectus.prepare", version: 1, handler: service.prepareIndustryProspectus },
          { kind: "query", name: "content-generation.industry-prospectus.read", version: 1, handler: service.readIndustryProspectus },
          { kind: "command", name: "content-generation.meeting-prep.parse-request", version: 1, handler: service.parseMeetingPrepRequest },
          { kind: "command", name: "content-generation.meeting-prep.generate", version: 1, handler: service.generateMeetingPrep },
          { kind: "query", name: "content-generation.meeting-prep.read", version: 1, handler: service.readMeetingPrep },
          { kind: "query", name: "content-generation.meeting-prep.list-by-company", version: 1, handler: service.listMeetingPrepByCompany },
          { kind: "query", name: "content-generation.meeting-prep.render-pdf", version: 1, handler: service.renderMeetingPrepPdf },
          { kind: "command", name: "content-generation.meeting-sum.generate", version: 1, handler: service.generateMeetingSum },
          { kind: "query", name: "content-generation.meeting-sum.read", version: 1, handler: service.readMeetingSum },
          { kind: "query", name: "content-generation.meeting-sum.read-by-request-id", version: 1, handler: service.readMeetingSumByRequestId },
          { kind: "query", name: "content-generation.meeting-sum.versions", version: 1, handler: service.listMeetingSumVersions },
          { kind: "query", name: "content-generation.meeting-sum.render-pdf", version: 1, handler: service.renderMeetingSumPdf },
          { kind: "command", name: "content-generation.entry-presentation.ensure", version: 1, handler: service.ensureEntryPresentation },
          { kind: "command", name: "content-generation.entry-presentation.invalidate", version: 1, handler: service.invalidateEntryPresentation },
          { kind: "query", name: "content-generation.entry-presentation.status", version: 1, handler: service.readEntryPresentationStatus },
          { kind: "query", name: "content-generation.entry-presentation.download", version: 1, handler: service.readEntryPresentationDownload },
          { kind: "query", name: "content-generation.batch.status", version: 1, handler: service.getBatchStatus },
          { kind: "query", name: "content-generation.batch.recent", version: 1, handler: service.listRecentBatches }
        ],
        contributions: workerLifecycle ? {
          workers: { name: "content-generation.batch-ingest", service }
        } : {}
      };
    }
  });
}

function assertIngestPort(port) {
  for (const method of ["ingestMaterials", "researchCompany"]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Content generation ingest port method unavailable: ${method}`);
    }
  }
  return port;
}

function assertIndustryDocumentPort(port) {
  for (const method of [
    "createPaperAnalysis", "retryPaperAnalysis", "preparePaperPayload", "readPaper",
    "isPaperAnalysisReady", "createProspectusAnalysis", "retryProspectusAnalysis",
    "prepareProspectusPayload", "readProspectus"
  ]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Content generation industry document port method unavailable: ${method}`);
    }
  }
  return port;
}

function invokeIndustryDocument(port, method, args) {
  return invokeOptionalPort(port, method, args, "行业文档生成能力未启用");
}

function assertMeetingSumPort(port) {
  for (const method of ["generate", "read", "readByRequestId", "listVersions", "renderPdf"]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Content generation meeting sum port method unavailable: ${method}`);
    }
  }
  return port;
}

function assertMeetingPrepPort(port) {
  for (const method of ["parseRequest", "generate", "getLatest", "listByCompany", "renderBriefPdf"]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Content generation meeting prep port method unavailable: ${method}`);
    }
  }
  return port;
}

function assertPresentationPort(port) {
  for (const method of [
    "ensurePresentation", "invalidateEntry", "readPresentationStatus", "readPresentationDownload"
  ]) {
    if (typeof port?.[method] !== "function") {
      throw new Error(`Content generation presentation port method unavailable: ${method}`);
    }
  }
  return port;
}

function invokeOptionalPort(port, method, args, error) {
  return port ? port[method](...args) : Result.fail(error, { unavailable: true });
}

function assertBatchQueue(queue) {
  for (const method of ["submitBatch", "getBatchStatus", "listRecentBatches"]) {
    if (typeof queue?.[method] !== "function") {
      throw new Error(`Content generation batch queue method unavailable: ${method}`);
    }
  }
  return queue;
}

module.exports = {
  CONTENT_GENERATION_MODULE_CAPABILITIES,
  createContentGenerationModule
};
