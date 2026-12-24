const { assertTextFragment } = require("./helpers/text-assertions.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { renderUsCompanyRadarView } = require("../frontend/us-company/view.js");

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

test("US radar candidate action buttons use compact button sizing", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    radarFilter: "all",
    status: {
      config: {},
      metrics: { active: 1, ready: 1 },
      runs: [],
      candidates: [{
        id: "candidate_ready",
        nameEn: "Ready AI",
        status: "auto_publish_ready",
        confidence: 0.9,
        publishedUsCompanyId: "us_ready",
        updatedAt: "2026-07-07T00:00:00.000Z"
      }]
    }
  });

  assert.match(root.innerHTML, /class="us-radar-row-actions"/);
  assert.match(root.innerHTML, /class="ghost-button compact-button" type="button" data-us-company="us_ready"/);
  assert.match(root.innerHTML, /class="ghost-button compact-button" type="button" data-us-radar-action="create-ingest-job"/);
  assert.doesNotMatch(root.innerHTML, /class="text-button"/);
});

test("US radar renders configurable search address and search test result", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: { directBingBaseUrl: "https://www.bing.com" },
      candidates: [],
      runs: [],
      metrics: {}
    },
    actionResult: {
      ok: true,
      message: "搜索测试完成",
      searchTest: {
        query: "Omen AI Series A",
        providers: ["BingDirect"],
        urlCount: 1,
        hydratedPages: 1,
        pages: [{
          url: "https://techcrunch.com/2026/06/omen-ai",
          title: "Omen AI raises Series A",
          intent: "BingNewsFallback/manual_test",
          rawTextLength: 320
        }]
      }
    }
  });

  assert.match(root.innerHTML, /id="usRadarDirectBingBaseUrlInput"/);
  assertTextFragment(root.innerHTML, "https://www.bing.com");
  assert.match(root.innerHTML, /data-us-radar-search-test/);
  assert.match(root.innerHTML, /Omen AI Series A/);
  assert.match(root.innerHTML, /BingDirect/);
  assertTextFragment(root.innerHTML, "techcrunch.com");
});

test("US radar candidate actions prefer native US route when both entry ids exist", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    radarFilter: "all",
    status: {
      candidates: [{
        id: "candidate_patronus",
        nameEn: "Patronus AI",
        status: "published_new",
        publishedEntryId: "entry_mr1ntbb7_8by1f",
        publishedUsCompanyId: "entry_mr1ntbb7_8by1f"
      }]
    }
  });

  assert.match(root.innerHTML, /data-us-company="entry_mr1ntbb7_8by1f"/);
  assert.doesNotMatch(root.innerHTML, /data-entry="entry_mr1ntbb7_8by1f"/);
});

test("US radar renders review actions for China-company archives", () => {
  const { renderCandidateActions } = require("../frontend/us-company/view-radar-candidate-renderer.js");
  const html = renderCandidateActions({ id: "candidate_cn", status: "archived_china_company" }, String);

  assert.match(html, /data-us-radar-action="confirm-china-company"/);
  assert.match(html, /data-us-radar-action="restore-china-company"/);
  assert.doesNotMatch(html, /create-ingest-job/);
});

test("US radar renders entity review conflict and reset action", () => {
  const { renderCandidateActions } = require("../frontend/us-company/view-radar-candidate-renderer.js");
  const html = renderCandidateActions({
    id: "mixed",
    status: "entity_review_required",
    entityReviewStatus: "required"
  }, (value) => String(value));

  assert.match(html, /reset-entity-identity/);
  assert.match(html, /重置关联并重评/);
  assert.doesNotMatch(html, /create-ingest-job/);
});

test("US radar candidate actions render compact manual source form and status", () => {
  const { renderCandidateActions } = require("../frontend/us-company/view-radar-candidate-renderer.js");
  const html = renderCandidateActions({
    id: "candidate_manual",
    status: "low_confidence",
    manualEvidenceUrls: [
      { url: "https://example.com/about", status: "fetched", evaluationStatus: "supporting" },
      { url: "https://other.test/news", status: "fetched", evaluationStatus: "rejected", evaluationReason: "内容与目标公司不匹配" }
    ]
  }, escapeHtml);

  assert.match(html, /data-us-radar-evidence-urls="candidate_manual"/);
  assert.match(html, /data-us-radar-action="submit-evidence-urls"/);
  assert.match(html, /抓取并重评/);
  assert.match(html, /example\.com：已采用/);
  assert.match(html, /other\.test：未采用/);
});

test("US radar view shows ingest progress and entry actions", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    radarFilter: "all",
    status: {
      config: {},
      candidates: [
        {
          id: "queued",
          nameEn: "Queue AI",
          status: "auto_publish_ready",
          ingestStatus: "queued",
          ingestJobId: "job_us_company_radar_queued",
          sourceUrl: "https://example.com/queue-ai"
        },
        {
          id: "published",
          nameEn: "Acme AI",
          status: "published_new",
          ingestStatus: "completed",
          publishedEntryId: "entry_acme_ai",
          publishedEntryTitle: "Acme AI"
        }
      ],
      runs: []
    }
  });

  assert.match(root.innerHTML, /同步入库状态/);
  assert.match(root.innerHTML, /入库排队中/);
  assert.match(root.innerHTML, /us-radar-workflow-card running/);
  assert.match(root.innerHTML, /等待入库任务执行/);
  assert.match(root.innerHTML, /<span class="radar-candidate-status running"[^>]*>排队<\/span>/);
  assert.match(root.innerHTML, /data-us-radar-action="reconcile-ingest-jobs"/);
  assert.match(root.innerHTML, /<span class="radar-candidate-status success"[^>]*>已生成<\/span>/);
  assert.match(root.innerHTML, /<span class="radar-candidate-status success"[^>]*>入库完成<\/span>/);
  assert.match(root.innerHTML, /入库已完成/);
  assert.match(root.innerHTML, /data-us-company="entry_acme_ai"/);
  assert.doesNotMatch(root.innerHTML, /data-entry="entry_acme_ai"/);
});

test("US radar view distinguishes hold reasons from publish-ready candidates", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    radarFilter: "all",
    status: {
      config: {},
      candidates: [
        {
          id: "positioning",
          nameEn: "Positioning AI",
          status: "enriched",
          enrichmentStatus: "succeeded",
          automationDecision: { action: "hold", missing: ["公司定位需说明业务/产品"] }
        },
        {
          id: "funding",
          nameEn: "Funding AI",
          status: "enriched",
          enrichmentStatus: "succeeded",
          automationDecision: { action: "hold", missing: ["至少 2 个融资字段"] }
        },
        {
          id: "ready",
          nameEn: "Ready AI",
          status: "auto_publish_ready"
        }
      ],
      runs: []
    }
  });

  assert.match(root.innerHTML, /待补公司定位/);
  assert.match(root.innerHTML, /待补融资信息/);
  assert.match(root.innerHTML, /可入库 <span>1<\/span>/);
  assert.match(root.innerHTML, /需处理 <span>3<\/span>/);
  assert.doesNotMatch(root.innerHTML, />待补<\/span>/);
});

test("US radar view renders discovery source status", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [],
      sourceResults: [
        { id: "techcrunch", label: "TechCrunch", type: "rss", url: "https://techcrunch.com/feed/", sourceStrength: "strong", ok: true, fetched: 20, candidates: 3 },
        { id: "broken", label: "Broken Feed", ok: false, error: "500 fetch failed" }
      ],
      runs: []
    }
  });

  assert.match(root.innerHTML, /<details class="panel radar-secondary-panel">/);
  assert.match(root.innerHTML, /来源状态/);
  assert.match(root.innerHTML, /TechCrunch/);
  assert.match(root.innerHTML, /rss · strong/);
  assertTextFragment(root.innerHTML, "techcrunch.com");
  assert.match(root.innerHTML, /抓取 20 条 · 候选 3 条/);
  assert.match(root.innerHTML, /Broken Feed/);
  assert.match(root.innerHTML, /500 fetch failed/);
});

test("US radar view renders a collapsed discovery funnel and source health panel", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [],
      runs: [],
      discoveryMetrics: { total: 20, discovered: 4, extracted: 10, rejected: 5, failed: 1, newLast24h: 6 },
      discoveryHealth: { status: "warning", alerts: [{ message: "连续 3 轮没有新建公司" }] },
      discoveryQueryLedger: [{ runCount: 4, newEventCount: 2 }],
      discoverySourceHealth: [{
        sourceId: "techcrunch",
        runCount: 4,
        successCount: 3,
        fetchedCount: 40,
        newEventCount: 5,
        consecutiveFailures: 1
      }]
    }
  });

  assert.match(root.innerHTML, /<details class="panel radar-secondary-panel">\s*<summary[^>]*>\s*<h3>发现漏斗与健康状态<\/h3>/);
  assert.match(root.innerHTML, /待抽取/);
  assert.match(root.innerHTML, /24 小时新增/);
  assert.match(root.innerHTML, /techcrunch/);
  assert.match(root.innerHTML, /75% 成功/);
  assert.match(root.innerHTML, /健康状态/);
  assert.match(root.innerHTML, /连续 3 轮没有新建公司/);
});

test("US radar view renders automation gate config fields", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {
        autoLinkEnabled: "1",
        autoPublishEnabled: "1",
        autoPublishMinConfidence: "0.88",
        autoLinkMinConfidence: "0.93",
        minSources: "3",
        minStrongSources: "2",
        requireWebsite: "1",
        requireUsLocation: "1",
        lowConfidenceRetentionDays: "120"
      },
      metrics: {
        blockingReasons: { positioning: 7, funding: 2, sources: 1, retryExhausted: 3 }
      },
      candidates: [],
      runs: []
    }
  });

  assert.match(root.innerHTML, /<details class="compact-settings-details">/);
  assert.match(root.innerHTML, /id="usRadarAutoPublishInput"/);
  assert.match(root.innerHTML, /id="usRadarAutoPublishConfidenceInput"[^>]+value="0.88"/);
  assert.match(root.innerHTML, /id="usRadarMinSourcesInput"[^>]+value="3"/);
  assert.match(root.innerHTML, /id="usRadarMinStrongSourcesInput"[^>]+value="2"/);
  assert.match(root.innerHTML, /id="usRadarMaxEnrichmentAttemptsInput"[^>]+value="2"/);
  assert.match(root.innerHTML, /id="usRadarEnrichmentTimeoutInput"[^>]+value="180"/);
  assert.match(root.innerHTML, /证据耗尽转等待前保留天数（0=立即转入）/);
  assert.match(root.innerHTML, /证据耗尽自动转入等待/);
  assert.match(root.innerHTML, /id="usRadarLowConfidenceRetentionInput"[^>]+value="120"/);
  assert.match(root.innerHTML, /id="usRadarAutoArchiveInsufficientEvidenceInput"/);
  assert.match(root.innerHTML, /定位待补<\/span><strong>7/);
  assert.match(root.innerHTML, /重试耗尽<\/span><strong>3/);
  assert.match(root.innerHTML, /id="usRadarManualCompanyInput"/);
  assert.match(root.innerHTML, /data-us-radar-add-company/);
  assert.doesNotMatch(root.innerHTML, /id="usRadarAutoLinkInput"|id="usRadarAutoLinkConfidenceInput"|id="usRadarRequireWebsiteInput"|id="usRadarRequireUsLocationInput"|id="usRadarSearchProviderInput"|id="usRadarChromiumSearchBaseUrlInput"|id="usRadarStartupSiteSearchEnabledInput"|创业站点搜索|Chromium Search|Bocha|DeepSeek|外部 WebSearch|data-us-radar-action="archive-stale-low-confidence"/);
});

test("US radar view renders source summary in run history", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [],
      runs: [{
        reason: "manual",
        finishedAt: "2026-06-30T00:00:00.000Z",
        found: 3,
        stored: 5,
        enriched: 1,
        sourceSummary: { total: 4, ok: 3, failed: 1, fetched: 42, candidates: 3 }
      }]
    }
  });

  assert.match(root.innerHTML, /来源 3\/4/);
  assert.match(root.innerHTML, /失败 1/);
  assert.match(root.innerHTML, /抓取 42/);
});

test("US radar view renders ingest material preview for publish-ready candidate", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        status: "auto_publish_ready",
        website: "https://acme.ai",
        oneLinerZh: "Acme AI 是一家美国创业公司。",
        fundingRound: "seed",
        fundingAmount: "$12M",
        investors: "Example Ventures",
        sourceEvidence: [{ field: "website", value: "https://acme.ai", sourceUrl: "https://acme.ai", sourceStrength: "strong" }]
      }],
      runs: []
    }
  });

  assert.match(root.innerHTML, /入库材料预览/);
  assert.match(root.innerHTML, /公司名称：Acme AI/);
  assert.match(root.innerHTML, /融资金额：\$12M/);
  assert.match(root.innerHTML, /投资方：Example Ventures/);
  assert.match(root.innerHTML, /\[E1\] website/);
});

test("US radar view filters candidate table by state", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    radarFilter: "ready",
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [
        { id: "raw", nameEn: "Raw Discovery", status: "discovered" },
        { id: "ready", nameEn: "Ready AI", status: "auto_publish_ready" }
      ],
      runs: []
    }
  });

  assert.match(root.innerHTML, /data-us-radar-filter="ready"/);
  assert.match(root.innerHTML, /class="active" data-us-radar-filter="ready"/);
  assert.match(root.innerHTML, /Ready AI/);
  assert.doesNotMatch(root.innerHTML, /Raw Discovery/);
});

test("US radar view defaults to active candidates and hides completed rows", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [
        { id: "published", nameEn: "Published AI", status: "published_new", publishedUsCompanyId: "us_published" },
        { id: "archived", nameEn: "Archived AI", status: "archived_low_confidence" }
      ],
      runs: []
    }
  });

  assert.match(root.innerHTML, /data-us-radar-filter="active"/);
  assert.match(root.innerHTML, /class="active" data-us-radar-filter="active"/);
  assert.match(root.innerHTML, /当前筛选下暂无候选/);
  assert.match(root.innerHTML, />已生成 <span>1<\/span>/);
  assert.doesNotMatch(root.innerHTML, /Published AI/);
  assert.doesNotMatch(root.innerHTML, /Archived AI/);
});

test("US radar view search filters candidate table", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    radarSearch: "example.com",
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [
        { id: "one", nameEn: "Acme AI", status: "discovered", website: "https://example.com" },
        { id: "two", nameEn: "Other AI", status: "discovered", website: "https://other.ai" }
      ],
      runs: []
    }
  });

  assert.match(root.innerHTML, /data-us-radar-search/);
  assert.match(root.innerHTML, /Acme AI/);
  assert.doesNotMatch(root.innerHTML, /Other AI/);
});

test("US radar view renders latest run filter for generated candidates", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    radarFilter: "latest",
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      latestRun: { id: "run_latest", finishedAt: "2026-06-30T00:00:00.000Z" },
      candidates: [
        { id: "published", nameEn: "Acme AI", status: "published_new", publishedEntryId: "entry_1", lastSeenRunId: "run_latest" },
        { id: "old", nameEn: "Old AI", status: "published_new", publishedEntryId: "entry_2", lastSeenRunId: "run_old" }
      ],
      runs: [{ id: "run_latest", finishedAt: "2026-06-30T00:00:00.000Z" }]
    }
  });

  assert.match(root.innerHTML, /data-us-radar-filter="latest"/);
  assert.match(root.innerHTML, /本轮 <span>1<\/span>/);
  assert.match(root.innerHTML, /Acme AI/);
  assert.doesNotMatch(root.innerHTML, /Old AI/);
});
