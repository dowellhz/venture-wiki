const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/ingest-view-model.js");

test("ingest view model validates ingest form and research template labels", () => {
  const vm = create({});

  assert.equal(vm.selectedIndustryResearchTemplate("commercial"), "commercial");
  assert.equal(vm.selectedIndustryResearchTemplate("unknown"), "industry_overview");
  assert.equal(vm.industryResearchTemplateLabel("investment"), "投资价值");
  assert.deepEqual(vm.getIngestFormConfig("researchReportIngestForm"), {
    formId: "researchReportIngestForm",
    kind: "research-report",
    entryType: "行业",
    nameSelector: "#researchReportNameInput",
    fileSelector: "",
    pasteSelector: "",
    submitSelector: "#researchReportSubmitBtn",
    messageSelector: "#researchReportMessage"
  });
  assert.equal(vm.getIngestFormConfig("unknown").formId, "companyIngestForm");
  assert.equal(vm.getIngestFormConfig("companyIngestForm").entryType, "公司");
  assert.equal(vm.getIngestFormConfig("personIngestForm").entryType, "人物");

  assert.deepEqual(vm.validateIngestForm({ entryType: "公司", entryName: "" }), {
    ok: false,
    focus: "name",
    message: "请先填写公司名称。"
  });
  assert.deepEqual(vm.validateIngestForm({ entryType: "人物", entryName: "张三" }), {
    ok: false,
    focus: "name",
    message: "请上传或粘贴人物资料，不能只用姓名生成人物条目。"
  });
  assert.equal(vm.validateIngestForm({ entryType: "人物", entryName: "张三", pasted: "张三现任蓝海智能 CEO。" }).ok, true);
  assert.equal(vm.validateIngestForm({ entryType: "行业", entryName: "具身智能" }).ok, true);
});

test("ingest view model owns pending lifecycle", () => {
  let pending = null;
  let selectedDraftId = "";
  let counter = 0;
  const vm = create({
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => "2026-06-24T00:00:00.000Z",
    getIngestPending: () => pending,
    setIngestPending: (next) => { pending = next; },
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  const created = vm.createIngestPending({
    companyName: "AI存储",
    uploader: "示例用户",
    channel: "网页上传",
    fileCount: 0,
    hasText: false,
    entryType: "行业",
    deepResearch: true
  });
  assert.equal(created.jobId, "job_ingest_1");
  assert.equal(created.steps[1].name, "Open Deep Research 检索");
  assert.equal(selectedDraftId, "job_ingest_1");

  vm.setPendingStage(2, "生成中");
  assert.deepEqual(pending.steps.map((step) => step.state), ["done", "done", "running", "pending"]);
  assert.equal(pending.message, "生成中");

  vm.failPending("失败", (value) => `清洗：${value}`);
  assert.equal(pending.status, "failed");
  assert.equal(pending.message, "清洗：失败");

  vm.clearPending();
  assert.equal(pending, null);
});

test("ingest view model can own pending lifecycle internally", () => {
  let selectedDraftId = "";
  let counter = 0;
  const vm = create({
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => "2026-06-24T00:00:00.000Z",
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  assert.equal(vm.getPending(), null);
  const created = vm.createGenericPending({
    prefix: "job_custom",
    title: "后台处理中",
    message: "处理中",
    steps: [{ name: "步骤", state: "running" }]
  });
  assert.equal(created.id, "job_custom_1");
  assert.equal(vm.getPending().id, "job_custom_1");
  assert.equal(selectedDraftId, "job_custom_1");

  vm.patchPending({ status: "completed" });
  assert.equal(vm.getPending().status, "completed");
  vm.clearPending();
  assert.equal(vm.getPending(), null);
});

test("ingest view model retains compact progress events", () => {
  let pending = { id: "job_1", status: "running", steps: [] };
  const vm = create({
    getIngestPending: () => pending,
    setIngestPending: (next) => { pending = next; }
  });
  const events = Array.from({ length: 90 }, (_, index) => ({
    stage: index % 10 === 0 ? "field-update" : "work",
    fieldKind: index % 10 === 0 ? "summary" : "",
    field: "",
    message: `event ${index}`,
    updatedAt: `2026-06-24T00:00:${String(index).padStart(2, "0")}.000Z`
  }));

  const retained = vm.retainProgressEventsForPreview(events);
  assert.ok(retained.length <= 120);
  assert.ok(retained.some((event) => event.stage === "field-update"));

  vm.setBackendProgress(events);
  assert.deepEqual(pending.backendProgress, retained);
});

test("ingest view model builds background job status progress patches", () => {
  const vm = create({ now: () => "2026-06-24T00:00:00.000Z" });

  assert.deepEqual(vm.buildRecoverProgressEvent({ stageIndex: 3, detail: "missing" }), {
    stage: "recover",
    stageIndex: 3,
    message: "检测到服务重启导致旧任务失效，正在自动重新提交后台任务。",
    detail: "missing",
    updatedAt: "2026-06-24T00:00:00.000Z"
  });

  assert.deepEqual(vm.buildExpiredProgressEvent({ detail: "" }), {
    stage: "expired",
    stageIndex: 2,
    message: "后台任务不存在或已过期，通常是服务重启后旧任务 ID 已失效。",
    detail: "任务不存在或已过期",
    updatedAt: "2026-06-24T00:00:00.000Z"
  });

  const retryPatch = vm.buildPollingRetryPatch({ pollFailures: 2, detail: "Load failed" });
  assert.equal(retryPatch.pollFailures, 2);
  assert.equal(retryPatch.message, "后端连接暂时中断，正在重试轮询（第 2 次）。任务可能仍在后台运行。");
  assert.equal(retryPatch.backendProgress[0].stage, "polling");
  assert.equal(retryPatch.backendProgress[0].detail, "Load failed");
});
