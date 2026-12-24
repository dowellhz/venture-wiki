const { JSDOM } = require("jsdom");
const assert = require("node:assert/strict");
const test = require("node:test");

global.window = global;
require("../radar-company/view.js");

test("financing radar renders exhausted evidence as blocked instead of generic failure", () => {
  const escapeHtml = (value) => String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const candidate = {
    id: "candidate_exhausted",
    companyName: "证据耗尽公司",
    status: "新公司，待入库",
    autoIngestStatus: "failed",
    autoIngestError: "补证已达到上限",
    workflow: {
      stage: "evidence_pending",
      outcome: "blocked",
      blockingCode: "source_evidence_exhausted",
      nextAction: "await_new_evidence"
    },
    autoIngestBlock: {
      blocked: true,
      code: "source_evidence_exhausted",
      label: "待新证据",
      detail: "等待新来源或人工补充证据。",
      severity: "warning"
    }
  };

  const metrics = global.WikiFinancingRadarCandidateView.buildRadarCandidateMetrics([candidate]);
  const html = global.WikiFinancingRadarCandidateView.renderCandidateTable([candidate], escapeHtml, (value) => value);

  assert.equal(metrics.blocked, 1);
  assert.equal(metrics.failed, 0);
  assert.match(html, /radar-candidate-status warning[^>]*>待新证据<\/span>/);
  assert.match(html, /data-radar-action="submit-evidence-urls"/);
  assert.doesNotMatch(html, /data-radar-action="retry-candidate"/);
});

test("financing radar renders ingest status beside financing event", () => {
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: (selector) => selector === "#financingRadarView" ? root : null,
    status: {
      config: {},
      metrics: {},
      runs: [],
      candidates: [{
        id: "candidate_1",
        companyName: "CroíValve",
        financingDate: "2026-06-24",
        round: "B轮",
        amount: "2700万美元",
        investors: "Business Growth Fund",
        sourceUrl: "https://example.com/news",
        discoveredAt: "2026-06-24T16:00:00.000Z",
        status: "新公司，待入库",
        autoIngestStatus: "running",
        autoIngestJob: {
          id: "job_financing_radar_1",
          type: "ingest-materials",
          displayMode: "company-ingest",
          status: "running",
          progress: {
            stage: "field-update",
            message: "正在生成「风险与观点」。",
            updatedAt: "2026-07-03T15:48:16.468Z"
          }
        }
      }]
    },
    actionResult: null,
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatAuditTime: (value) => value
  });

  assert.doesNotMatch(root.innerHTML, /<th>状态<\/th>/);
  assert.match(root.innerHTML, /radar-financing-line/);
  assert.match(root.innerHTML, /2026-06-24 · B轮 · 2700万美元/);
  assert.match(root.innerHTML, /radar-candidate-status running[^>]*>入库中<\/span>/);
  assert.match(root.innerHTML, /公司入库 · 运行中 · 生成字段 · 正在生成「风险与观点」。 · 2026-07-03T15:48:16.468Z/);
});

test("financing radar renders non-company jobs as simple backend task progress", () => {
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: (selector) => selector === "#financingRadarView" ? root : null,
    status: {
      config: {},
      metrics: {},
      runs: [],
      candidates: [{
        id: "candidate_1",
        companyName: "测试公司",
        status: "新公司，待入库",
        autoIngestStatus: "running",
        autoIngestJob: {
          id: "job_material_vector_index_1",
          type: "material-vector-index",
          displayMode: "simple",
          status: "running",
          progress: { message: "正在后台写入向量索引" }
        }
      }]
    },
    actionResult: null,
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatAuditTime: (value) => value
  });

  assert.match(root.innerHTML, /向量索引 · 运行中 · 正在后台写入向量索引/);
  assert.doesNotMatch(root.innerHTML, /公司入库 · 运行中 · 正在后台写入向量索引/);
});

test("financing radar renders recent company ingest jobs", () => {
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: (selector) => selector === "#financingRadarView" ? root : null,
    status: {
      config: {},
      metrics: {},
      runs: [],
      candidates: [],
      ingestJobs: [{
        id: "job_financing_radar_1",
        type: "ingest-materials",
        displayMode: "company-ingest",
        status: "completed",
        payload: { companyName: "已入库公司" },
        progress: { stage: "completed", message: "AI 更新已生成，正在自动确认并发布。" },
        result: { ok: true, autoApproved: true, entryId: "entry_1", entryTitle: "已入库公司" },
        completedAt: "2026-07-04T01:00:00.000Z"
      }]
    },
    actionResult: null,
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatAuditTime: (value) => value
  });

  assert.match(root.innerHTML, /企业入库任务/);
  assert.match(root.innerHTML, /已入库公司/);
  assert.match(root.innerHTML, /公司入库 · 已入库 · 公司条目已自动发布/);
  assert.match(root.innerHTML, /data-entry="entry_1"/);
});

test("financing radar only shows requeue action for failed candidates", () => {
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: (selector) => selector === "#financingRadarView" ? root : null,
    radarFilter: "failed",
    status: {
      config: {},
      metrics: {},
      runs: [],
      candidates: [{
        id: "candidate_retrying",
        companyName: "等待公司",
        status: "新公司，待入库",
        autoIngestStatus: "retrying",
        autoIngestAttempts: 1
      }, {
        id: "candidate_failed",
        companyName: "失败公司",
        status: "新公司，待入库",
        autoIngestStatus: "failed",
        autoIngestError: "入库失败"
      }]
    },
    actionResult: null,
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatAuditTime: (value) => value
  });

  const requeueActions = root.innerHTML.match(/data-radar-action="retry-candidate"/g) || [];
  assert.match(root.innerHTML, /失败项重新排队/);
  assert.equal(requeueActions.length, 1);
  assert.match(root.innerHTML, /data-radar-candidate-id="candidate_failed"/);
  assert.doesNotMatch(root.innerHTML, />重试</);
});

test("financing radar groups candidates by ingest status tabs", () => {
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: (selector) => selector === "#financingRadarView" ? root : null,
    radarFilter: "failed",
    status: {
      config: {},
      metrics: {},
      runs: [],
      candidates: [{
        id: "pending_1",
        companyName: "待入库公司",
        status: "新公司，待入库"
      }, {
        id: "failed_1",
        companyName: "失败公司",
        status: "新公司，待入库",
        autoIngestStatus: "failed",
        autoIngestError: "质量门禁"
      }, {
        id: "done_1",
        companyName: "完成公司",
        status: "已存在，已入库",
        autoIngestStatus: "succeeded",
        entryId: "entry_done"
      }, {
        id: "existing_1",
        companyName: "已有公司",
        status: "已存在，已入库"
      }]
    },
    actionResult: null,
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatAuditTime: (value) => value
  });

  assert.match(root.innerHTML, /data-radar-filter="active"[^>]*>待处理 <span>1<\/span>/);
  assert.match(root.innerHTML, /data-radar-filter="pending"[^>]*>待入库 <span>1<\/span>/);
  assert.match(root.innerHTML, /data-radar-filter="succeeded"[^>]*>已入库 <span>1<\/span>/);
  assert.match(root.innerHTML, /data-radar-filter="existing"[^>]*>已存在 <span>1<\/span>/);
  assert.match(root.innerHTML, /data-radar-filter="failed"[^>]*>失败 <span>1<\/span>/);
  assert.match(root.innerHTML, /失败公司/);
  assert.doesNotMatch(root.innerHTML, /待入库公司/);
  assert.doesNotMatch(root.innerHTML, /完成公司/);
  assert.doesNotMatch(root.innerHTML, /新公司，待入库 · 失败/);
});

test("financing radar shows auto ingest blocks instead of pending ingest status", () => {
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: (selector) => selector === "#financingRadarView" ? root : null,
    radarFilter: "blocked",
    status: {
      config: {},
      metrics: {},
      runs: [],
      candidates: [{
        id: "pending_1",
        companyName: "待入库公司",
        status: "新公司，待入库"
      }, {
        id: "blocked_1",
        companyName: "证据不足公司",
        status: "新公司，待入库",
        manualEvidenceUrls: [{ url: "https://example.com/evidence", status: "fetched" }],
        manualEvidenceEvaluation: { status: "succeeded", ready: false, missing: ["公司业务定义"] },
        autoIngestBlock: {
          blocked: true,
          code: "source-evidence-not-ready",
          label: "待补证据",
          detail: "来源正文或业务/融资证据不足，暂不能自动入库。",
          severity: "warning"
        }
      }]
    },
    actionResult: null,
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatAuditTime: (value) => value
  });

  assert.match(root.innerHTML, /data-radar-filter="pending"[^>]*>待入库 <span>1<\/span>/);
  assert.match(root.innerHTML, /data-radar-filter="blocked"[^>]*>待补\/阻塞 <span>1<\/span>/);
  assert.match(root.innerHTML, /data-radar-filter="active"[^>]*>待处理 <span>1<\/span>/);
  assert.match(root.innerHTML, /证据不足公司/);
  assert.match(root.innerHTML, /radar-candidate-status warning[^>]*>待补证据<\/span>/);
  assert.match(root.innerHTML, /自动入库阻塞：待补证据：来源正文或业务\/融资证据不足，暂不能自动入库。/);
  assert.match(root.innerHTML, /data-radar-evidence-urls="blocked_1"/);
  assert.match(root.innerHTML, /data-radar-action="submit-evidence-urls"/);
  assert.match(root.innerHTML, />补证据<\/button>/);
  assert.match(root.innerHTML, /data-radar-action="reevaluate-evidence"/);
  assert.match(root.innerHTML, /重新评估已保存证据/);
  assert.match(root.innerHTML, /手工证据评估未通过：公司业务定义/);
  assert.doesNotMatch(root.innerHTML, /待入库公司/);
});

test("financing radar shows deleted candidates with explicit restore action", () => {
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: (selector) => selector === "#financingRadarView" ? root : null,
    radarFilter: "blocked",
    status: {
      config: {},
      metrics: {},
      runs: [],
      candidates: [{
        id: "deleted_1",
        companyName: "Walden",
        status: "已归档",
        autoIngestStatus: "suppressed",
        autoIngestSuppression: {
          blocked: true,
          code: "entry-deleted",
          reason: "人工删除错误实体"
        },
        autoIngestBlock: {
          blocked: true,
          code: "entry-deleted",
          label: "已删除，禁止重建",
          detail: "人工删除错误实体",
          severity: "danger"
        }
      }]
    },
    actionResult: null,
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatAuditTime: (value) => value
  });

  assert.match(root.innerHTML, /已删除，禁止重建/);
  assert.match(root.innerHTML, /data-radar-action="restore-deleted-candidate"/);
  assert.match(root.innerHTML, /data-radar-candidate-id="deleted_1"/);
});
test("recovery panel exposes waiting reasons and versioned retry while escaping remote text", () => {
  const escapeHtml = value => String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const root = { innerHTML: "" };
  global.WikiFinancingRadarView.renderFinancingRadarView({
    $: () => root, escapeHtml, formatAuditTime: value => value,
    status: { recoveries: { available: true,
      counts: [{ status: "waiting", count: 1 }],
      records: [{ taskId: 'task"1', companyName: "<unsafe>", error: "<script>bad</script>", status: "waiting", revision: 8, totalAttempts: 16 }]
    } }
  });
  assert.match(root.innerHTML, /入库恢复/);
  assert.match(root.innerHTML, /data-radar-action="retry-recovery"/);
  assert.match(root.innerHTML, /data-radar-recovery-revision="8"/);
  assert.equal(JSDOM.fragment(root.innerHTML).querySelector("unsafe, script"), null);
  assert.match(root.innerHTML, />16<\/td>/);
});


test("radar renders verified artifact counts separately and marks absent evidence as unavailable", () => {
  const root = { innerHTML: "" };
  const render = artifacts => global.WikiFinancingRadarView.renderFinancingRadarView({
    $: () => root, status: { metrics: { autoIngestSucceeded: 9, artifacts } },
    escapeHtml: value => String(value).replace(/</g, "&lt;"), formatAuditTime: value => value
  });
  render(undefined);
  assert.match(root.innerHTML, /关联产物尚未核对/);
  render({ candidatesWithPublishedCompany: 2, candidatesWithDraftRecord: 0, observedAt: "<time>" });
  assert.match(root.innerHTML, /入库成功状态<\/span><strong>9/);
  assert.match(root.innerHTML, /关联已发布公司<\/span><strong>2/);
  assert.match(root.innerHTML, /保留草稿<\/span><strong>0/);
  assert.match(root.innerHTML, /草稿引用缺失<\/span><strong>未核对/);
  assert.match(root.innerHTML, /不是新增公司数/);
  assert.match(root.innerHTML, /&lt;time>/);
});


test("notification diagnostics expose uncertainty and only offer verified reconciliation controls", () => {
  const root = { innerHTML: "" };
  const render = notifications => global.WikiFinancingRadarView.renderFinancingRadarView({
    $: () => root, status: { notifications },
    escapeHtml: value => String(value || "").replace(/</g, "&lt;"), formatAuditTime: value => value
  });
  render({ available: true, staleAfterMs: 1800000, counts: { uncertain: 8 }, hasMore: true,
    records: [{ notifyKey: "job:one", revision: 4, companyKey: "<unsafe>", updatedAt: "2026-09-30T00:00:00Z",
      deliveryStatus: "uncertain", notifyResult: { error: "<error>" } }] });
  assert.match(root.innerHTML, /送达不确定 8/);
  assert.match(root.innerHTML, /超过 30 分钟/);
  assert.match(root.innerHTML, /仅显示最早的部分记录/);
  assert.match(root.innerHTML, /&lt;unsafe>/);
  assert.match(root.innerHTML, /data-radar-action="confirm-notification-delivered"/);
  assert.match(root.innerHTML, /data-radar-action="retry-notification-after-verification"/);
  assert.doesNotMatch(root.innerHTML, /<unsafe>|<error>|data-radar-action="resend/);
  render({ available: false });
  assert.match(root.innerHTML, /通知诊断暂不可用/);
  assert.doesNotMatch(root.innerHTML, /暂无未确认通知/);
});
test("candidate table renders recovery timing and retained source counts with escaped errors", () => {
  const { renderCandidateTable } = require("../radar-company/candidate-view.js");
  const escapeHtml = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const html = renderCandidateTable([{ id: "c", companyName: "示例", manualEvidenceExecution: {
    label: "等待自动重试", sourceCount: 2, detail: "已保存来源", nextRetryAt: "2026-09-30T00:00:00Z",
    error: '<img src=x onerror="alert(1)">', receipt: { committedAt: "2026-09-29T00:00:00Z" }
  } }], escapeHtml, value => value);
  assert.match(html, /role="status"/); assert.match(html, /本次已确认 2 个来源/);
  assert.match(html, /下次重试时间：2026-09-30/); assert.match(html, /最近保存：2026-09-29/);
  assert.match(html, /&lt;img/); assert.doesNotMatch(html, /<img/);
});
