const test = require("node:test");
const assert = require("node:assert/strict");
const { createApprovalWorkflowService } = require("./helpers/entry-workflow-approval.js");

test("approveDraft keeps structured company intro instead of financing news summary", async () => {
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "杉岩数据资料",
      parsedText: "杉岩数据成立于2014年，提供企业级软件定义存储产品和解决方案。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "杉岩数据",
      type: "公司",
      summary: "企业级存储服务商杉岩数据获 1.5 亿元 B+ 轮融资 杉岩数据今日宣布获得 B+ 轮融资，融资金额 1.5 亿元。",
      companyIntro: "企业级存储服务商杉岩数据获 1.5 亿元 B+ 轮融资 杉岩数据今日宣布获得 B+ 轮融资，融资金额 1.5 亿元。",
      companyIntroData: {
        basicInfo: { 公司名称: "深圳市杉岩数据技术有限公司", CEO: "陈坚", 成立时间: "2014年" },
        products: { content: "杉岩数据是一家企业级软件定义存储产品和解决方案提供商，主要解决海量非结构化数据的存储、管理和智能化应用。" },
        businessModel: { content: "面向政府、金融、运营商、制造等行业客户提供产品和解决方案。" }
      },
      sections: {
        公司简介: "企业级存储服务商杉岩数据获 1.5 亿元 B+ 轮融资。",
        核心业务: "杉岩数据是一家企业级软件定义存储产品和解决方案提供商，主要解决海量非结构化数据的存储、管理和智能化应用。",
        商业模式: "面向政府、金融、运营商、制造等行业客户提供产品和解决方案。"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-25"
    }],
    pipeline: []
  };
  const service = createApprovalWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {}
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.match(state.entries[0].companyIntro, /公司基本信息/);
  assert.match(state.entries[0].companyIntro, /产品与服务/);
  assert.match(state.entries[0].companyIntro, /企业级软件定义存储产品和解决方案/);
  assert.doesNotMatch(state.entries[0].companyIntro, /^企业级存储服务商杉岩数据获 1\.5 亿元 B\+ 轮融资/);
  assert.match(state.entries[0].summary, /企业级软件定义存储产品和解决方案/);
  assert.doesNotMatch(state.entries[0].summary, /^企业级存储服务商杉岩数据获 1\.5 亿元 B\+ 轮融资/);
  assert.match(state.entries[0].sections.公司简介, /企业级软件定义存储产品和解决方案/);
  assert.doesNotMatch(state.entries[0].sections.公司简介, /产品与服务|公司基本信息/);
});

test("approveDraft canonicalizes company summary, intro section, and CEO before quality gate", async () => {
  const audits = [];
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "Momenta资料",
      parsedText: "Momenta是一家自动驾驶技术公司，面向车企提供量产辅助驾驶和Robotaxi解决方案。Momenta创始人兼CEO为曹旭东。Momenta曾完成B轮融资，此后完成C轮融资。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "Momenta",
      type: "公司",
      summary: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。",
      companyIntro: [
        "1. 一句话简介",
        "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。",
        "",
        "2. 公司基本信息",
        "公司名称：Momenta",
        "",
        "3. 创始团队",
        "Momenta创始人兼CEO为曹旭东。曹旭东毕业于清华大学，曾任职于微软、商汤等公司。",
        "",
        "5. 产品与服务",
        "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。"
      ].join("\n"),
      companyIntroData: {
        oneLine: { content: "消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。" },
        basicInfo: { 公司名称: "Momenta" },
        foundingTeam: { content: "Momenta创始人兼CEO为曹旭东。曹旭东毕业于清华大学，曾任职于微软、商汤等公司。" },
        products: { content: "Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶、Robotaxi及世界模型驱动的自动驾驶解决方案。" }
      },
      sections: {
        公司简介: "1. 一句话简介 消息称Momenta已秘密递交香港IPO申请。2. 公司基本信息 公司名称：Momenta。5. 产品与服务 Momenta是一家自动驾驶与物理AI技术公司。",
        CEO: "Momenta创始人兼CEO为曹旭东。曹旭东毕业于清华大学，曾任职于微软、商汤等公司。",
        融资历史: "| 时间 | 轮次 | 金额 |\n| --- | --- | --- |\n| 2016年 | A轮 | 500万美元 |\n| 2021年 | C轮 | 5亿美元 |"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-25"
    }],
    pipeline: []
  };
  const service = createApprovalWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async (type, payload) => { audits.push({ type, payload }); }
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true });

  assert.equal(result.ok, true);
  assert.match(state.entries[0].summary, /自动驾驶与物理AI技术公司/);
  assert.doesNotMatch(state.entries[0].summary, /^消息称/);
  assert.equal(state.entries[0].companyIntroData.basicInfo.CEO, "曹旭东");
  assert.equal(state.entries[0].sections.公司简介, state.entries[0].summary);
  assert.match(state.entries[0].companyIntro, /曹旭东/);
  assert(audits.some((item) => item.type === "company.canonicalize"));
  const gateAudit = audits.find((item) => item.type === "company.quality_gate");
  assert.equal(gateAudit.payload.decision, "ready");
  assert(gateAudit.payload.findings.includes("financing_history_missing_known_round"));
  assert.equal(gateAudit.payload.findings.includes("company_one_line_not_definition"), false);
  assert.equal(gateAudit.payload.findings.includes("company_intro_section_template_dump"), false);
});

test("approveDraft replaces website title chain summary with structured company intro", async () => {
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "蚂蚁动力官网",
      parsedText: "江苏蚂蚁动力科技有限公司专注于压电微泵及微流体系统解决方案。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "蚂蚁动力",
      type: "公司",
      summary: "蚂蚁动力 - 公司详情 - 产品介绍 医疗微流体芯片泵 为微流控芯片实验室提供核心流体驱动部件。",
      companyIntro: [
        "1. 一句话简介",
        "江苏蚂蚁动力科技有限公司是压电微泵及微流体系统解决方案提供商，专注于超声气泵、VR压电冷却泵和医疗微流体芯片泵的研发、生产与销售。",
        "",
        "2. 公司基本信息",
        "公司名称：江苏蚂蚁动力科技有限公司"
      ].join("\n"),
      companyIntroData: {
        oneLine: {
          content: "江苏蚂蚁动力科技有限公司是压电微泵及微流体系统解决方案提供商，专注于超声气泵、VR压电冷却泵和医疗微流体芯片泵的研发、生产与销售。"
        },
        basicInfo: { 公司名称: "江苏蚂蚁动力科技有限公司" }
      },
      sections: {
        公司简介: "江苏蚂蚁动力科技有限公司是压电微泵及微流体系统解决方案提供商。",
        核心业务: "公司专注于超声气泵、VR压电冷却泵和医疗微流体芯片泵。"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-25"
    }],
    pipeline: []
  };
  const service = createApprovalWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {}
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.match(state.entries[0].summary, /压电微泵及微流体系统解决方案提供商/);
  assert.doesNotMatch(state.entries[0].summary, /公司详情|产品介绍/);
});

test("approveDraft strips underscore website title chain before publishing company fields", async () => {
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "北京茵诺医药科技有限公司官网",
      parsedText: "北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "茵诺医药",
      type: "公司",
      summary: "公司介绍_关于茵诺_北京茵诺医药科技有限公司官网 北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业。",
      companyIntro: "公司介绍_关于茵诺_北京茵诺医药科技有限公司官网 北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业。",
      companyIntroData: {
        oneLine: { content: "北京茵诺医药科技有限公司是一家创新药研发生产企业，专注于诊断和靶向药物研发。" },
        basicInfo: { 公司名称: "北京茵诺医药科技有限公司" }
      },
      sections: {
        公司简介: "公司介绍_关于茵诺_北京茵诺医药科技有限公司官网 北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业。",
        融资历史: "| 轮次 | 时间 | 投资方 |\n| --- | --- | --- |\n| E轮 | 2026-03 | 观新生元创投、人合资本 |",
        财务与经营数据: "官网/公开资料披露：累计融资金额750+ Million RMB，研发中心2600+㎡，授权发明专利20项。"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-25"
    }],
    pipeline: []
  };
  const service = createApprovalWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {}
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.doesNotMatch(state.entries[0].summary, /公司介绍_关于|官网/);
  assert.doesNotMatch(state.entries[0].sections.公司简介, /公司介绍_关于|官网/);
  assert.match(state.entries[0].sections.融资历史, /E轮/);
  assert.match(state.entries[0].sections.财务与经营数据, /累计融资金额750\+ Million RMB/);
});

test("approveDraft replaces source metadata summary with structured company intro", async () => {
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "星辰天合招股书",
      parsedText: "星辰天合是一家AI数据基础设施提供商，提供AI数据湖存储和AI训推存储解决方案。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "星辰天合",
      type: "公司",
      summary: "来源sehk26012700111_c.pdf 来源地址：browser-local://sehk26012700111_c.pdf;",
      companyIntro: [
        "1. 一句话简介",
        "星辰天合是一家AI数据基础设施提供商，核心业务包括AI数据湖存储和AI训推存储解决方案。",
        "",
        "2. 公司基本信息",
        "公司名称：星辰天合（北京）数据科技有限公司"
      ].join("\n"),
      companyIntroData: {
        oneLine: {
          content: "星辰天合是一家AI数据基础设施提供商，核心业务包括AI数据湖存储和AI训推存储解决方案。"
        },
        basicInfo: { 公司名称: "星辰天合（北京）数据科技有限公司" }
      },
      sections: {
        公司简介: "星辰天合是一家AI数据基础设施提供商。",
        核心业务: "核心业务包括AI数据湖存储和AI训推存储解决方案。"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-25"
    }],
    pipeline: []
  };
  const service = createApprovalWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {}
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.match(state.entries[0].summary, /AI数据基础设施提供商/);
  assert.doesNotMatch(state.entries[0].summary, /来源|browser-local|\.pdf/);
});
