const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/ingest-action-controller.js");
const { create: createIngestViewModel } = require("../frontend/ingest-view-model.js");

test("ingest action controller defaults hidden channel to web upload", async () => {
  let posted = null;
  let pending = null;
  const elements = {
    "#companyIngestSubmitBtn": { disabled: false },
    "#companyIngestMessage": { textContent: "" },
    "#uploaderInput": { value: "研究员" },
    "#companyNameIngestInput": { value: "蓝海智能", focus() {} },
    "#companyFileInput": { files: [], value: "" },
    "#companyPasteInput": { value: "公司资料" }
  };
  const ingestViewModel = createIngestViewModel({
    id: () => "job_1",
    now: () => "2026-01-01T00:00:00.000Z",
    setIngestPending: (next) => { pending = next; },
    setSelectedDraftId: () => {}
  });
  const controller = create({
    $: (selector) => elements[selector] || null,
    apiBase: "http://localhost",
    apiClient: {},
    ingestViewModel,
    appViewModel: { setBackendAvailable() {} },
    reviewViewModel: {},
    backgroundJobController: {
      postJsonWithNetworkRetry: (route, body) => {
        posted = { route, body };
        return Promise.resolve({ ok: true, accepted: true, jobId: body.jobId || "job_1" });
      }
    },
    createIngestPending: (input) => ingestViewModel.createIngestPending(input),
    setIngestPendingStage: (index, message) => ingestViewModel.setPendingStage(index, message),
    findExistingEntryForIngest: () => null,
    render: () => {},
    switchView: () => {},
    pollBackgroundJob: () => {},
    rememberUploader: () => {},
    syncIngestForms: () => {}
  });

  await controller.processIngestion({ preventDefault() {}, currentTarget: { id: "companyIngestForm" } });

  assert.equal(pending.channel, "网页上传");
  assert.equal(posted.route, "/api/ingest-materials");
  assert.equal(posted.body.channel, "网页上传");
  assert.equal(posted.body.materials[0].sourceType, "员工上传资料");
});

test("ingest action controller posts industry research requirements", async () => {
  let posted = null;
  let completedView = "";
  const switchedViews = [];
  const elements = {
    "#researchReportSubmitBtn": { disabled: false },
    "#researchReportMessage": { textContent: "" },
    "#uploaderInput": { value: "研究员" },
    "#researchReportNameInput": { value: "High Bandwidth Flash", focus() {} },
    "#industryResearchTemplateInput": { value: "technical" },
    "#researchReportRequirementsInput": { value: "参考来源必须给出 URL\n没有 URL 的资料写入待核验参考" }
  };
  const ingestViewModel = createIngestViewModel({
    id: () => "job_research",
    now: () => "2026-01-01T00:00:00.000Z",
    setIngestPending: () => {},
    setSelectedDraftId: () => {}
  });
  const controller = create({
    $: (selector) => elements[selector] || null,
    apiBase: "http://localhost",
    apiClient: {},
    ingestViewModel,
    appViewModel: { setBackendAvailable() {} },
    reviewViewModel: {},
    backgroundJobController: {
      postJsonWithNetworkRetry: (route, body) => {
        posted = { route, body };
        return Promise.resolve({ ok: true, accepted: true, jobId: body.jobId || "job_research" });
      }
    },
    createIngestPending: (input) => ingestViewModel.createIngestPending(input),
    setIngestPendingStage: (index, message) => ingestViewModel.setPendingStage(index, message),
    selectedIndustryResearchTemplate: () => "technical",
    industryResearchTemplateLabel: () => "技术研究",
    findExistingEntryForIngest: () => null,
    render: () => {},
    switchView: (view) => switchedViews.push(view),
    pollBackgroundJob: (_jobId, options) => {
      completedView = options.onCompleted({ ok: true, entryId: "entry_hbf", entryTitle: "High Bandwidth Flash" });
    },
    rememberUploader: () => {},
    syncIngestForms: () => {}
  });

  await controller.processIngestion({ preventDefault() {}, currentTarget: { id: "researchReportIngestForm" } });

  assert.equal(posted.route, "/api/ingest-materials");
  assert.equal(posted.body.entryType, "行业");
  assert.equal(posted.body.researchTemplate, "technical");
  assert.equal(posted.body.researchRequirements, "参考来源必须给出 URL\n没有 URL 的资料写入待核验参考");
  assert.equal(elements["#researchReportRequirementsInput"].value, "");
  assert.deepEqual(switchedViews, ["wiki", "wiki"]);
  assert.equal(completedView, "wiki");
});

test("ingest action controller posts person ingest payload", async () => {
  let posted = null;
  const elements = {
    "#personIngestSubmitBtn": { disabled: false },
    "#personIngestMessage": { textContent: "" },
    "#uploaderInput": { value: "研究员" },
    "#personNameIngestInput": { value: "张三", focus() {} },
    "#personFileInput": { files: [], value: "" },
    "#personPasteInput": { value: "张三现任蓝海智能 CEO，并曾任某云厂商产品负责人。" }
  };
  const ingestViewModel = createIngestViewModel({
    id: () => "job_person",
    now: () => "2026-01-01T00:00:00.000Z",
    setIngestPending: () => {},
    setSelectedDraftId: () => {}
  });
  const controller = create({
    $: (selector) => elements[selector] || null,
    apiBase: "http://localhost",
    apiClient: {},
    ingestViewModel,
    appViewModel: { setBackendAvailable() {} },
    reviewViewModel: {},
    backgroundJobController: {
      postJsonWithNetworkRetry: (route, body) => {
        posted = { route, body };
        return Promise.resolve({ ok: true, accepted: true, jobId: body.jobId || "job_person" });
      }
    },
    createIngestPending: (input) => ingestViewModel.createIngestPending(input),
    setIngestPendingStage: (index, message) => ingestViewModel.setPendingStage(index, message),
    findExistingEntryForIngest: () => null,
    render: () => {},
    switchView: () => {},
    pollBackgroundJob: () => {},
    rememberUploader: () => {},
    syncIngestForms: () => {}
  });

  await controller.processIngestion({ preventDefault() {}, currentTarget: { id: "personIngestForm" } });

  assert.equal(posted.route, "/api/ingest-materials");
  assert.equal(posted.body.entryType, "人物");
  assert.equal(posted.body.entryName, "张三");
  assert.equal(posted.body.companyName, "");
  assert.equal(posted.body.materials[0].entryType, "人物");
  assert.match(posted.body.materials[0].text, /蓝海智能 CEO/);
});

test("ingest action controller routes industry completion to industry home", async () => {
  let completedRouteCalled = false;
  let completedView = "";
  const typeRouteCalls = [];
  const switchedViews = [];
  const elements = {
    "#researchReportSubmitBtn": { disabled: false },
    "#researchReportMessage": { textContent: "" },
    "#uploaderInput": { value: "研究员" },
    "#researchReportNameInput": { value: "LLM Memory 技术研究", focus() {} },
    "#industryResearchTemplateInput": { value: "technical" },
    "#researchReportRequirementsInput": { value: "" }
  };
  const ingestViewModel = createIngestViewModel({
    id: () => "job_research_no_entry",
    now: () => "2026-01-01T00:00:00.000Z",
    setIngestPending: () => {},
    setSelectedDraftId: () => {}
  });
  const controller = create({
    $: (selector) => elements[selector] || null,
    apiBase: "http://localhost",
    apiClient: {},
    ingestViewModel,
    appViewModel: { setBackendAvailable() {} },
    reviewViewModel: {},
    backgroundJobController: {
      postJsonWithNetworkRetry: (_route, body) => Promise.resolve({ ok: true, accepted: true, jobId: body.jobId || "job_research_no_entry" })
    },
    createIngestPending: (input) => ingestViewModel.createIngestPending(input),
    setIngestPendingStage: (index, message) => ingestViewModel.setPendingStage(index, message),
    selectedIndustryResearchTemplate: () => "technical",
    industryResearchTemplateLabel: () => "技术研究",
    findExistingEntryForIngest: () => null,
    render: () => {},
    switchView: (view) => switchedViews.push(view),
    pollBackgroundJob: (_jobId, options) => {
      completedView = options.onCompleted({ ok: true, entryId: "entry_industry_report" });
    },
    selectWikiTypeRoute: (type, options) => {
      typeRouteCalls.push([type, options]);
    },
    selectCompletedEntryRoute: () => {
      completedRouteCalled = true;
      return false;
    },
    rememberUploader: () => {},
    syncIngestForms: () => {}
  });

  await controller.processIngestion({ preventDefault() {}, currentTarget: { id: "researchReportIngestForm" } });

  assert.equal(completedView, "wiki");
  assert.equal(completedRouteCalled, false);
  assert.deepEqual(typeRouteCalls, [
    ["行业", { page: 1 }],
    ["行业", { page: 1 }]
  ]);
  assert.deepEqual(switchedViews, ["wiki", "wiki"]);
  assert.equal(elements["#researchReportMessage"].textContent, "行业研究报告已发布，已返回行业首页。");
});

test("ingest action controller opens published paper analysis entry before draft review", async () => {
  let posted = null;
  let completedView = "";
  let selectedEntryId = "";
  const switchedViews = [];
  const typeRouteCalls = [];
  const alerts = [];
  const elements = {
    "#paperAnalysisSubmitBtn": { disabled: false, textContent: "生成" },
    "#paperAnalysisMessage": { textContent: "" },
    "#uploaderInput": { value: "研究员" },
    "#paperAnalysisTitleInput": { value: "DeepSeek-V3 Technical Report", focus() {} },
    "#paperAnalysisUrlInput": { value: "https://arxiv.org/pdf/2606.19348v1.pdf", focus() {} },
    "#paperAnalysisFileInput": { files: [], value: "", focus() {} },
    "#paperAnalysisFocusInput": { value: "商业化价值" },
    "#paperAnalysisDeepInput": { checked: true }
  };
  const ingestViewModel = createIngestViewModel({
    id: () => "job_paper",
    now: () => "2026-01-01T00:00:00.000Z",
    setIngestPending: () => {},
    setSelectedDraftId: () => {}
  });
  const controller = create({
    $: (selector) => elements[selector] || null,
    apiBase: "http://localhost",
    apiClient: {},
    ingestViewModel,
    appViewModel: { setBackendAvailable() {} },
    reviewViewModel: {},
    backgroundJobController: {
      postJsonWithNetworkRetry: (route, body) => {
        posted = { route, body };
        return Promise.resolve({ ok: true, accepted: true, jobId: body.jobId || "job_paper" });
      }
    },
    createIngestPending: (input) => ingestViewModel.createIngestPending(input),
    render: () => {},
    switchView: (view) => switchedViews.push(view),
    selectWikiTypeRoute: (type, options) => typeRouteCalls.push([type, options]),
    pollBackgroundJob: (_jobId, options) => {
      completedView = options.onCompleted({ ok: true, draftId: "draft_paper", entryId: "entry_paper" });
    },
    selectEntryRoute: (entryId) => { selectedEntryId = entryId; },
    alertUser: (message) => alerts.push(message),
    rememberUploader: () => {},
    syncIngestForms: () => {}
  });

  await controller.processPaperAnalysis({ preventDefault() {} });

  assert.equal(posted.route, "/api/industry-papers");
  assert.equal(posted.body.entryType, undefined);
  assert.equal(posted.body.title, "DeepSeek-V3 Technical Report");
  assert.equal(posted.body.industryTitle, undefined);
  assert.equal(completedView, "wiki");
  assert.equal(selectedEntryId, "entry_paper");
  assert.deepEqual(typeRouteCalls, [["行业", { page: 1 }]]);
  assert.deepEqual(switchedViews, ["wiki"]);
  assert.deepEqual(alerts, ["论文解读任务已提交，后台正在处理。"]);
  assert.equal(elements["#paperAnalysisMessage"].textContent, "论文解读已生成，正在打开详情页。");
});

test("ingest action controller finds existing company by alias", () => {
  const controller = create({
    getState: () => ({
      entries: [
        { id: "entry_1", type: "公司", status: "已发布", title: "蓝海智能科技有限公司", companyAliases: ["蓝海智能"] }
      ]
    }),
    normalizeEntryName: (value) => String(value || "").replace(/(科技有限公司|有限公司)$/g, "").toLowerCase(),
    parseCompanyAliases: (value) => Array.isArray(value) ? value : []
  });

  assert.equal(controller.findExistingEntryForIngest("公司", "蓝海智能")?.id, "entry_1");
});

test("ingest action controller collects regenerate client sources", () => {
  const controller = create({
    getState: () => ({
      entries: [{ id: "entry_1", sourceIds: ["src_1", "src_2", "src_3"] }],
      sources: [
        { id: "src_1", channel: "人工添加 URL", title: "URL" },
        { id: "src_2", channel: "系统抓取", title: "跳过" },
        { id: "src_3", channel: "系统抓取", sourcePriority: "upload-first", title: "上传优先" }
      ]
    })
  });

  const sources = controller.collectRegenerateClientSources("entry_1");

  assert.deepEqual(sources.map((source) => source.id), ["src_1", "src_3"]);
  sources[0].title = "mutated";
  assert.equal(controller.collectRegenerateClientSources("entry_1")[0].title, "URL");
});

test("ingest action controller routes person regenerate sources to person enrichment", async () => {
  let postedRoute = "";
  let personPayload = null;
  let switchedView = "";
  const controller = create({
    apiBase: "http://localhost",
    getState: () => ({
      entries: [{ id: "person_1", type: "人物", title: "孙天祥" }],
      sources: []
    }),
    appViewModel: { setBackendAvailable() {} },
    backgroundJobController: {
      postJsonWithNetworkRetry: (route) => {
        postedRoute = route;
        return Promise.resolve({ ok: true, accepted: true, jobId: "job_1" });
      }
    },
    commitPendingEntrySources: async () => ({
      ok: true,
      sources: [{
        id: "src_profile",
        channel: "人工添加 URL",
        title: "个人主页",
        path: "https://example.com/tianxiang-sun/",
        publicPages: [{ url: "https://example.com/tianxiang-sun/" }]
      }]
    }),
    runPersonEnrichment: async (_entryId, payload) => {
      personPayload = payload;
      return { ok: true };
    },
    switchView: (view) => { switchedView = view; },
    render: () => {},
    renderBackendStatus: () => {},
    alertUser: (message) => { throw new Error(message); }
  });

  await controller.regenerateEntry("person_1");

  assert.equal(postedRoute, "");
  assert.equal(personPayload.mode, "manual_url");
  assert.equal(personPayload.url, "https://example.com/tianxiang-sun/");
  assert.equal(personPayload.sourceType, "media");
  assert.equal(switchedView, "wiki");
});

test("ingest action controller keeps ordinary person URLs as media sources", async () => {
  let personPayload = null;
  const controller = create({
    apiBase: "http://localhost",
    getState: () => ({
      entries: [{ id: "person_1", type: "人物", title: "王五" }],
      sources: []
    }),
    appViewModel: { setBackendAvailable() {} },
    commitPendingEntrySources: async () => ({
      ok: true,
      sources: [{
        id: "src_news",
        channel: "人工添加 URL",
        title: "采访报道",
        path: "https://example.com/interview"
      }]
    }),
    runPersonEnrichment: async (_entryId, payload) => {
      personPayload = payload;
      return { ok: true };
    },
    switchView: () => {},
    render: () => {},
    renderBackendStatus: () => {},
    alertUser: (message) => { throw new Error(message); }
  });

  await controller.regenerateEntry("person_1");

  assert.equal(personPayload.mode, "manual_url");
  assert.equal(personPayload.url, "https://example.com/interview");
  assert.equal(personPayload.sourceType, "media");
});
