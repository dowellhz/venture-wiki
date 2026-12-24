const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryApprovalQualityGateService } = require("../entry/entry-approval-quality-gate-service.js");
const { createCompanyDraftQualityPolicy } = require("../company/public.js");
const { evaluateProspectusPublication } = require("../industry-prospectus/public.js");
const { buildValidProspectusReport, buildValidResearchDossier } = require("./helpers/industry-prospectus-fixtures.js");

function createService(audits = []) {
  return createEntryApprovalQualityGateService({
    minParsedTextLength: 10,
    companyQualityPolicy: createCompanyDraftQualityPolicy(),
    evaluateProspectusPublication,
    appendAuditEvent: async (type, payload) => audits.push({ type, payload }),
    writeState: async () => {}
  });
}

test("approval quality gate enforces fatal categories even when bypass is requested", async () => {
  const audits = [];
  const service = createService(audits);
  const result = await service.evaluateApprovalQualityGate({
    state: {},
    draft: { id: "draft1", type: "公司", title: "测试公司" },
    draftSources: [{
      id: "src1",
      parsedText: "公司名称：测试公司 系统已找到候选 URL，但未获得可直接引用的网页正文。请只生成待补充的条目框架。"
    }],
    payload: { autoApproved: true, bypassQualityGate: true },
    reviewer: "自动确认",
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业知识库公司。",
    companyIntro: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
    companyIntroData: {},
    sections: {}
  });

  assert.equal(Boolean(result.blocked), true);
  const audit = audits.find((item) => item.type === "company.quality_gate")?.payload;
  assert.equal(audit.publishDecision, "blocked");
  assert.equal(audit.enforced, true);
  assert.equal(audit.bypassRequested, true);
  assert.equal(audit.fatalBlocked, true);
});

test("approval quality gate records bypassed non-fatal blocked quality", async () => {
  const audits = [];
  const service = createService(audits);
  const result = await service.evaluateApprovalQualityGate({
    state: {},
    draft: { id: "draft1", type: "公司", title: "测试公司" },
    draftSources: [{
      id: "src1",
      parsedText: "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。"
    }],
    payload: { autoApproved: true, bypassQualityGate: true },
    reviewer: "自动确认",
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业知识库公司。",
    companyIntro: "测试公司是一家企业知识库公司，面向企业客户提供知识管理、资料检索和自动化研究工具。",
    companyIntroData: {
      oneLine: { content: "消息称测试公司完成新一轮融资。" }
    },
    sections: {}
  });

  assert.equal(result.blocked, null);
  const audit = audits.find((item) => item.type === "company.quality_gate")?.payload;
  assert.equal(audit.gateDecision, "blocked");
  assert.equal(audit.publishDecision, "bypassed");
  assert.equal(audit.enforced, false);
  assert.equal(audit.bypassed, true);
});

test("approval quality gate lets radar bypass non-fatal blocked quality above score floor", async () => {
  const audits = [];
  const service = createService(audits);
  const intro = "测试公司是一家企业知识库软件公司，面向企业客户提供资料整理、公开信息检索、自动化研究和内部问答工具，帮助投资、运营和管理团队沉淀企业资料、跟踪经营进展并形成可审计的知识库。";
  const navLine = "首页 新闻 产品 体育 财经 娱乐 科技 博客 图片 专栏 更多 收藏 邮箱 导航 登录后参与讨论 ".repeat(10);
  const dirtyButUsableSource = [
    "首页 新闻 产品 体育 财经 登录 注册 sina source=pc_sina utm_source=abc access_token=secret session=abc 登录 注册 我的订单 购物车 询价订单 热门现货",
    "%E6%B5%8B%E8%AF%95%E5%85%AC%E5%8F%B8 ".repeat(5),
    navLine,
    navLine,
    intro,
    "测试公司于2026年8月完成A轮融资，由测试资本投资。"
  ].join("\n");
  const result = await service.evaluateApprovalQualityGate({
    state: {},
    draft: {
      id: "draft1",
      type: "公司",
      title: "测试公司",
      fieldEvidence: [{ fieldLabel: "公司名称", status: "verified", sources: [{ quote: "测试公司" }] }]
    },
    draftSources: [{
      id: "src1",
      parsedText: dirtyButUsableSource
    }],
    payload: { autoApproved: true, bypassQualityGate: true, qualityProfile: "financing_radar" },
    reviewer: "融资雷达后台",
    title: "测试公司",
    type: "公司",
    summary: intro,
    companyIntro: intro,
    companyIntroData: {
      oneLine: { content: intro },
      basicInfo: { 公司名称: "测试公司", 所属行业: "企业知识库" },
      products: { content: intro }
    },
    sections: {
      公司简介: intro,
      本轮融资: [
        "| 时间 | 轮次 | 金额 | 股权投资方 | 估值 |",
        "| --- | --- | --- | --- | --- |",
        "| 2026年8月 | A轮 | - | 测试资本 | - |"
      ].join("\n")
    }
  });

  assert.equal(result.blocked, null);
  assert.equal(result.quality.status, "blocked");
  assert.ok(result.quality.score >= 44);
  const audit = audits.find((item) => item.type === "company.quality_gate")?.payload;
  assert.equal(audit.publishDecision, "allowed");
  assert.equal(audit.radarAutoPublishAllowed, true);
  assert.equal(audit.autoPublishBlocked, false);
});

test("approval quality gate never bypasses a blocked prospectus draft", async () => {
  const audits = [];
  const service = createService(audits);
  const report = buildValidProspectusReport();
  const finding = {
    code: "revenue_conflict",
    severity: "high",
    problem: "收入数字与招股书冲突"
  };
  const result = await service.evaluateApprovalQualityGate({
    state: {},
    draft: {
      id: "draft_prospectus",
      type: "行业",
      title: "基流科技港股 IPO 招股书解读",
      researchTemplate: "prospectus_analysis",
      researchPlan: {
        template: "prospectus_analysis",
        researchDossier: buildValidResearchDossier(),
        factAudit: { ok: false, findings: [finding], blockingFindings: [finding] }
      }
    },
    draftSources: [{ id: "source_1", parsedText: report }],
    payload: { bypassQualityGate: true },
    options: { persist: false },
    reviewer: "测试审核人",
    title: "基流科技港股 IPO 招股书解读",
    type: "行业",
    summary: "待审核",
    companyIntro: report,
    companyIntroData: {},
    sections: {}
  });

  assert.ok(result.blocked);
  assert.match(result.blocked.error, /收入数字与招股书冲突/u);
  assert.equal(audits.find((item) => item.type === "prospectus.quality_gate").payload.bypassRequested, true);
  assert.equal(audits.find((item) => item.type === "prospectus.quality_gate").payload.publishDecision, "blocked");
});

test("approval quality gate allows a prospectus whose structure and fact audit pass", async () => {
  const service = createService();
  const report = buildValidProspectusReport();
  const result = await service.evaluateApprovalQualityGate({
    state: {},
    draft: {
      id: "draft_prospectus_ready",
      type: "行业",
      title: "基流科技港股 IPO 招股书解读",
      researchTemplate: "prospectus_analysis",
      researchPlan: {
        template: "prospectus_analysis",
        researchDossier: buildValidResearchDossier(),
        factAudit: { ok: true, findings: [], blockingFindings: [] }
      }
    },
    draftSources: [{ id: "source_1", parsedText: report }],
    payload: {},
    options: { persist: false },
    reviewer: "测试审核人",
    title: "基流科技港股 IPO 招股书解读",
    type: "行业",
    summary: "审核通过",
    companyIntro: report,
    companyIntroData: {},
    sections: {}
  });

  assert.equal(result.blocked, null);
});
