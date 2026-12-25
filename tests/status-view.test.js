const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");

global.window = global;
const {
  renderStatusView,
  replaceOperationRun,
  renderOperationDetailError,
  formatBytes
} = require("../frontend/status-view.js");
const {
  buildPersonStatusLookup,
  hydratePersonJobRecord,
  hydratePersonJobStatusNames
} = require("../routes/api-router.js");

test("status view renders resource metrics and active jobs", () => {
  const node = { innerHTML: "" };
  renderStatusView({
    $: () => node,
    status: {
      time: "2026-06-26T05:20:00.000Z",
      process: {
        pid: 123,
        cpu: { percentSinceStart: 12.34, userMicros: 1000, systemMicros: 2000 },
        memory: { rss: 128 * 1024 * 1024, heapUsed: 32 * 1024 * 1024, heapTotal: 64 * 1024 * 1024 }
      },
      system: {
        cpuCount: 8,
        loadAverage: [1.2, 1.1, 1.0],
        memory: { used: 8 * 1024 * 1024 * 1024, total: 16 * 1024 * 1024 * 1024, free: 8 * 1024 * 1024 * 1024 }
      }
    },
    jobs: {
      activeJobs: [{
        jobId: "job_1",
        status: "running",
        type: "company-ingest",
        payload: { companyName: "茵诺医药" },
        progress: { message: "正在整理资料" },
        startedAt: "2026-06-26T05:19:00.000Z"
      }],
      completedJobs: [{ jobId: "job_done", status: "completed", payload: { companyName: "深度求索" }, completedAt: "2026-06-26T05:18:00.000Z" }]
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => value
  });

  assert.match(node.innerHTML, /系统状态/);
  assert.match(node.innerHTML, /进程 CPU/);
  assert.match(node.innerHTML, /茵诺医药/);
  assert.match(node.innerHTML, /正在整理资料/);
  assert.match(node.innerHTML, /<details class="status-section compact-settings-details">/);
  assert.match(node.innerHTML, /深度求索/);
  assert.doesNotMatch(node.innerHTML, /job_done/);
});

test("status view formats bytes", () => {
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1024 * 1024), "1.0 MB");
});

test("status view renders unified operation results with retained draft distinction", () => {
  const node = { innerHTML: "" };
  renderStatusView({
    $: () => node,
    status: {
      time: "2026-07-31T10:00:00.000Z",
      process: { pid: 123, cpu: {}, memory: {} },
      system: { cpuCount: 8, loadAverage: [], memory: {} }
    },
    operations: {
      runs: [{
        id: "job:job_draft",
        source: "job",
        title: "招股书分析 · 示例公司",
        state: "completed",
        outcome: "draft_blocked",
        blocking: true,
        message: "草稿已保留，发布被质量门阻断",
        finishedAt: "2026-07-31T09:00:00.000Z",
        metrics: { persisted: true },
        events: [{ at: "2026-07-31T09:00:00.000Z", message: "质量门检查完成" }]
      }],
      warnings: [{ source: "wiki_lint", error: "读取超时" }]
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => value
  });

  assert.match(node.innerHTML, /最近运行结果/);
  assert.match(node.innerHTML, /草稿已保留/);
  assert.match(node.innerHTML, /需要关注/);
  assert.match(node.innerHTML, /质量门检查完成/);
  assert.match(node.innerHTML, /Wiki Lint：读取超时/);
});

test("status view replaces an expanded operation with authoritative detail", () => {
  const dom = new JSDOM("<section id=\"systemStatusPanel\"></section>");
  const $ = (selector) => dom.window.document.querySelector(selector);
  renderStatusView({
    $,
    status: {
      time: "2026-07-31T10:00:00.000Z",
      process: { cpu: {}, memory: {} },
      system: { loadAverage: [], memory: {} }
    },
    operations: {
      runs: [{
        id: "job:job_1",
        source: "job",
        title: "知识入库",
        state: "completed",
        events: []
      }]
    },
    escapeHtml: String,
    formatDisplayTimestamp: String
  });
  const details = $("[data-operation-run-id]");
  details.open = true;

  assert.equal(replaceOperationRun({
    $,
    run: {
      id: "job:job_1",
      source: "job",
      title: "知识入库",
      state: "completed",
      events: [{ message: "权威详情事件" }]
    },
    escapeHtml: String,
    formatDisplayTimestamp: String
  }), true);
  assert.equal($("[data-operation-run-id]").open, true);
  assert.match($("#systemStatusPanel").innerHTML, /权威详情事件/);

  assert.equal(renderOperationDetailError({
    $,
    runId: "job:job_1",
    error: "详情读取超时",
    escapeHtml: String
  }), true);
  assert.match($("#systemStatusPanel").innerHTML, /详情读取超时/);
});

test("status view extracts readable report title from Feishu report progress", () => {
  const node = { innerHTML: "" };
  renderStatusView({
    $: () => node,
    status: {
      time: "2026-06-26T05:20:00.000Z",
      process: { pid: 123, cpu: {}, memory: {} },
      system: { cpuCount: 8, loadAverage: [], memory: {} }
    },
    jobs: {
      activeJobs: [{
        jobId: "job_feishu_report_om_x100b6cd797fed480c25e7fb68de07b5________technical",
        status: "running",
        progress: { message: "正在等待「并行存储技术研究」技术研究 Deep Research 完成。" },
        startedAt: "2026-06-26T08:51:32.000Z"
      }],
      completedJobs: []
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => value
  });

  assert.match(node.innerHTML, /并行存储技术研究/);
  assert.doesNotMatch(node.innerHTML, /job_feishu_report_om_x100b6cd/);
});

test("status view uses radar candidate company names for completed radar jobs", () => {
  const node = { innerHTML: "" };
  renderStatusView({
    $: () => node,
    status: {
      time: "2026-06-26T05:20:00.000Z",
      process: { pid: 123, cpu: {}, memory: {} },
      system: { cpuCount: 8, loadAverage: [], memory: {} }
    },
    jobs: {
      activeJobs: [],
      completedJobs: [{ jobId: "job_financing_radar_mqthacyr_zzicm", status: "completed" }]
    },
    radar: {
      candidates: [{
        companyName: "茵诺医药",
        autoIngestJobId: "job_financing_radar_mqthacyr_zzicm"
      }]
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => value
  });

  assert.match(node.innerHTML, /融资雷达 · 茵诺医药/);
  assert.doesNotMatch(node.innerHTML, /融资雷达任务/);
});

test("status view titles person enrichment jobs by person name", () => {
  const node = { innerHTML: "" };
  renderStatusView({
    $: () => node,
    status: {
      time: "2026-06-26T05:20:00.000Z",
      process: { pid: 123, cpu: {}, memory: {} },
      system: { cpuCount: 8, loadAverage: [], memory: {} }
    },
    jobs: {
      activeJobs: [{
        jobId: "job_person_enrich_person_1_company_1",
        status: "running",
        type: "person-ceo-enrichment",
        payload: { personName: "张立华", companyName: "飞捷科思" },
        progress: { message: "正在读取网页正文" }
      }],
      completedJobs: []
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => value
  });

  assert.match(node.innerHTML, /补全个人信息 · 张立华（飞捷科思）/);
  assert.doesNotMatch(node.innerHTML, /补全个人信息 · 飞捷科思<\/strong>/);
  assert.doesNotMatch(node.innerHTML, /person-enrichment/);
});

test("status job hydration fills missing person name from CEO relation", () => {
  const job = hydratePersonJobRecord({
    jobId: "job_person_ceo_profile_1",
    type: "person-enrichment",
    status: "completed",
    payload: { companyName: "Lycia Therapeutics" }
  }, [{
    id: "person_1",
    type: "人物",
    title: "Aetna Wun Trombley",
    personProfile: {
      companyRelations: [{ companyName: "Lycia Therapeutics", role: "CEO" }]
    }
  }]);

  assert.equal(job.payload.personName, "Aetna Wun Trombley");
});

test("status job hydration requests only relevant person entries", async () => {
  const calls = [];
  const status = await hydratePersonJobStatusNames({
    activeJobs: [{
      jobId: "job_person_profile_1",
      type: "person-enrichment",
      status: "running",
      payload: { personId: "person_1", companyName: "Lycia Therapeutics" }
    }],
    completedJobs: []
  }, async (lookup) => {
    calls.push(lookup);
    return [{
      id: "person_1",
      type: "人物",
      title: "Aetna Wun Trombley",
      personProfile: {
        companyRelations: [{ companyName: "Lycia Therapeutics", role: "CEO" }]
      }
    }];
  });

  assert.deepEqual(calls, [{
    personIds: ["person_1"],
    companyNames: [],
    limit: 10
  }]);
  assert.equal(status.activeJobs[0].payload.personName, "Aetna Wun Trombley");
});

test("person status lookup deduplicates bounded identifiers", () => {
  assert.deepEqual(buildPersonStatusLookup([
    { payload: { personId: "person_1", companyName: "Acme" } },
    { result: { personId: "person_1", companyName: "Acme" } },
    { progress: { personId: "person_2", companyName: "Beta" } }
  ]), {
    personIds: ["person_1", "person_2"],
    companyNames: ["Acme", "Beta"],
    limit: 12
  });
});

test("job polling searches company relations only for unresolved people", async () => {
  const calls = [];
  const activeJobs = [["ada", "Alpha"], ["missing", "Beta"], ["", "Gamma"]].map(([personId, companyName]) => ({
    type: "person-enrichment", payload: { personId, companyName }
  }));
  const status = await hydratePersonJobStatusNames({ activeJobs }, async lookup => {
    calls.push(lookup);
    return lookup.personIds.length
      ? [{ id: "ada", type: "人物", title: "Ada" }]
      : [{ id: "bea", type: "人物", title: "Bea", personProfile: { currentCompanies: ["Beta"] } }];
  });
  assert.deepEqual(calls, [
    { personIds: ["ada", "missing"], companyNames: [], limit: 12 },
    { personIds: [], companyNames: ["Beta", "Gamma"], limit: 12 }
  ]);
  assert.deepEqual(status.activeJobs.map(job => job.payload.personName), ["Ada", "Bea", undefined]);
});
