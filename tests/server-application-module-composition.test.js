"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildServerApplicationModuleCapabilities,
  createServerApplicationModuleCatalog
} = require("../server/server-application-module-composition.js");
const {
  US_COMPANY_MODULE_CAPABILITIES
} = require("../us-company/module.js");
const {
  AUTOMATION_MODULE_CAPABILITIES
} = require("../automation/module.js");

test("server composition enables identity and the same US company module used by the radar worker", async () => {
  const services = {
    usCompanyRadarCrawlerService: { fetchConfiguredSearchInfo: async () => ({ pages: [] }) },
    modelAnalysisService: {},
    contentRelationService: {},
    entryWorkflowService: {
      approveDraft: async ({ draftId }) => ({ ok: true, entryId: `entry-for-${draftId}` }),
      rejectDraft: async ({ draftId }) => ({ ok: true, draftId })
    },
    entryVersionApiService: {
      compareEntryVersion: async () => ({ ok: true }),
      createEntry: async () => ({ ok: true }),
      getEntryVersion: async () => ({ ok: true }),
      listEntryVersions: async () => ({ ok: true }),
      restoreEntryVersion: async () => ({ ok: true }),
      restoreEntryVersionField: async () => ({ ok: true }),
      updateEntry: async ({ entryId }) => ({ ok: true, entryId })
    },
    entryPdfService: {
      renderEntryPdf: async (entryId) => ({ ok: true, filename: `${entryId}.pdf` })
    },
    personDuplicateReviewStateService: {
      readPendingReviewState: async () => ({
        reviewQueue: [{
          id: "person_a::person_b",
          left: { id: "person_a", title: "张刘" },
          right: { id: "person_b", title: "张刘" },
          decision: { recommendedAction: "review" }
        }],
        summary: { queuedForReview: 1 }
      }),
      resolveReview: async (message) => ({ ok: true, ...message })
    }
  };
  const runtimeRefs = { postgresWikiStore: null };
  const catalog = await createServerApplicationModuleCatalog({
    container: { get: (name) => services[name] },
    stateAccess: {
      readState: async () => ({ usCompanyRadar: {} }),
      readClientStateCore: async () => ({ drafts: [] }),
      writeState: async () => {}
    },
    runtimeRefs,
    lifecycle: { getJobStatus: async () => null },
    appendAuditEvent: async () => {}
  });

  const admin = catalog.getCapability(US_COMPANY_MODULE_CAPABILITIES.ADMIN);
  const cnRadarAdmin = catalog.getCapability(AUTOMATION_MODULE_CAPABILITIES.CN_RADAR_ADMIN);
  services.applicationModuleCatalog = catalog;
  assert.equal(typeof admin.getStatus, "function");
  assert.equal((await cnRadarAdmin.getStatus()).ok, true);
  assert.deepEqual(catalog.describe().map((item) => item.name), [
    "entity-identity", "quality-decision", "retrieval-qa", "research", "content-generation", "workflow-runtime",
    "control-plane", "person", "automation", "reporting", "entry", "us-company"
  ]);
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.update",
    version: 1,
    message: { entryId: "entry_1", patch: { summary: "updated" } }
  }), { ok: true, entryId: "entry_1" });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "reporting.entry-pdf.render",
    version: 1,
    message: { entryId: "entry_1" }
  }), { ok: true, filename: "entry_1.pdf" });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.archive-draft",
    version: 1,
    message: { draftId: "draft_1", expectedDraftRevision: "revision_1" }
  }), { ok: true, draftId: "draft_1" });
  const reviewInbox = await catalog.executeContract({
    kind: "query",
    name: "control-plane.review-inbox.list",
    version: 1,
    message: {}
  });
  assert.equal(reviewInbox.summary.total, 1);
  assert.equal(reviewInbox.items[0].target.refId, "person_a::person_b");
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "workflow.job.enqueue",
    version: 1,
    message: { jobId: "job_1", type: "entry-regenerate", payload: {} }
  }), { ok: false, error: "持久任务队列未启用", unavailable: true });

  runtimeRefs.industryDocumentRuntime = {
    paperWorkflowService: {
      createPaperAnalysis: async (message, context) => ({ ok: true, message, context }),
      retryPaperAnalysis: async () => ({ ok: true }),
      readPaper: async (paperId) => ({ ok: true, paperId }),
      isAnalysisReady: () => true
    },
    prospectusWorkflowService: {
      createProspectusAnalysis: async () => ({ ok: true }),
      retryProspectusAnalysis: async () => ({ ok: true }),
      readProspectus: async (prospectusId) => ({ ok: true, prospectusId })
    }
  };
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "content-generation.industry-paper.read",
    version: 1,
    message: { paperId: "paper_1" }
  }), { ok: true, paperId: "paper_1" });
  runtimeRefs.meetingSumRuntime = {
    generate: async () => ({ ok: true }),
    read: async (requestId) => ({ id: requestId }),
    readByRequestId: async (requestId) => ({ id: `report-for-${requestId}` }),
    listVersions: async () => [],
    renderPdf: async () => ({ ok: true, buffer: Buffer.from("pdf") })
  };
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "content-generation.meeting-sum.read",
    version: 1,
    message: { requestId: "meeting_1" }
  }), { id: "meeting_1" });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "content-generation.meeting-sum.read-by-request-id",
    version: 1,
    message: { requestId: "job_1" }
  }), { id: "report-for-job_1" });
  runtimeRefs.meetingPrepService = {
    generate: async (request, context) => ({ ok: true, request, context }),
    getLatest: async (briefId) => ({ id: briefId }),
    listByCompany: async () => []
  };
  runtimeRefs.meetingPrepModelService = {
    parse: async (text, context) => ({ ok: true, text, context })
  };
  runtimeRefs.meetingPrepPdfService = {
    renderBriefPdf: async (brief) => ({ ok: true, brief })
  };
  const meetingPrepContext = { jobId: "job_prep" };
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "content-generation.meeting-prep.parse-request",
    version: 1,
    message: { text: "研究示例公司" },
    context: meetingPrepContext
  }), { ok: true, text: "研究示例公司", context: meetingPrepContext });
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "content-generation.meeting-prep.generate",
    version: 1,
    message: { request: { requestId: "prep_1" } },
    context: meetingPrepContext
  }), { ok: true, request: { requestId: "prep_1" }, context: meetingPrepContext });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "content-generation.meeting-prep.read",
    version: 1,
    message: { briefId: "brief_1" }
  }), { id: "brief_1" });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "content-generation.meeting-prep.render-pdf",
    version: 1,
    message: { brief: { id: "brief_1" } }
  }), { ok: true, brief: { id: "brief_1" } });
  runtimeRefs.entryPresentationJobService = {
    ensurePresentation: async (entryId, options) => ({ ok: true, entryId, options }),
    invalidateEntry: async () => ({ ok: true }),
    readPresentationStatus: async (entryId) => ({ ok: true, entryId, status: "ready" }),
    readPresentationDownload: async () => ({ ok: true, buffer: Buffer.from("pptx") })
  };
  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "content-generation.entry-presentation.ensure",
    version: 1,
    message: { entryId: "entry_1", options: { force: true } }
  }), { ok: true, entryId: "entry_1", options: { force: true } });
  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "content-generation.entry-presentation.status",
    version: 1,
    message: { entryId: "entry_1" }
  }), { ok: true, entryId: "entry_1", status: "ready" });
});

test("server composition can explicitly disable all optional application modules", async () => {
  const services = {
    usCompanyRadarCrawlerService: {},
    modelAnalysisService: {},
    contentRelationService: {}
  };
  const catalog = await createServerApplicationModuleCatalog({
    container: { get: (name) => services[name] },
    stateAccess: { readState: async () => ({}), writeState: async () => {} },
    runtimeRefs: {},
    lifecycle: {},
    appendAuditEvent: async () => {},
    modules: []
  });
  assert.deepEqual(catalog.describe(), []);
});

test("server composition does not expose full state capabilities in postgres mode", () => {
  const capability = US_COMPANY_MODULE_CAPABILITIES;
  const capabilities = buildServerApplicationModuleCapabilities({
    container: { get: () => ({}) },
    stateAccess: {
      readState: async () => { throw new Error("full state should not be read"); },
      writeState: async () => { throw new Error("full state should not be written"); }
    },
    runtimeRefs: { postgresWikiStore: { isEnabled: () => true } },
    lifecycle: {},
    appendAuditEvent: async () => {}
  });

  assert.deepEqual(capabilities[capability.STATE], { read: null, write: null });
  assert.equal(capabilities[capability.DIRECTORY_READER], null);
});
