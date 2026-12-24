const test = require("node:test");
const assert = require("node:assert/strict");
const { createApprovalService } = require("./helpers/entry-workflow-approval-fixtures.js");

test("approveDraft rebuilds financing formatted data after canonical financing backfill", async () => {
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "Momenta融资资料",
      parsedText: "Momenta于2016年完成A轮融资，2018年完成B轮融资，2021年完成C轮融资。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "Momenta",
      type: "公司",
      summary: "Momenta是一家自动驾驶技术公司。",
      companyIntro: "Momenta是一家自动驾驶技术公司。",
      companyIntroData: {
        oneLine: { content: "Momenta是一家自动驾驶技术公司。" },
        financing: {
          rounds: [
            { date: "2016年", round: "A轮", amount: "500万美元", investors: "蓝湖资本" },
            { date: "2018年", round: "B轮", amount: "2亿美元", investors: "腾讯、招商局资本" },
            { date: "2021年", round: "C轮", amount: "5亿美元", investors: "上汽集团、通用汽车" }
          ]
        }
      },
      sections: {
        公司简介: "Momenta是一家自动驾驶技术公司。",
        融资历史: "| 时间 | 轮次 | 金额 | 投资方 |\n| --- | --- | --- | --- |\n| 2016年 | A轮 | 500万美元 | 蓝湖资本 |\n| 2021年 | C轮 | 5亿美元 | 上汽集团、通用汽车 |"
      },
      formattedSections: {
        融资历史: {
          kind: "financingData",
          section: "融资历史",
          rounds: [
            { date: "2016年", round: "A轮", amount: "500万美元", investors: "蓝湖资本" },
            { date: "2021年", round: "C轮", amount: "5亿美元", investors: "上汽集团、通用汽车" }
          ]
        }
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-25"
    }],
    pipeline: []
  };
  const service = createApprovalService({
    getState: () => state,
    setState: (next) => { state = next; },
    now: () => "2026-06-25T00:00:00.000Z",
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true });

  assert.equal(result.ok, true);
  assert.match(state.entries[0].sections.融资历史, /B轮/);
  assert.deepEqual(
    state.entries[0].formattedSections.融资历史.rounds.map((round) => round.round),
    ["A轮", "B轮", "C轮"]
  );
});

test("approveDraft keeps existing prospectus source when company name is nested", async () => {
  let state = {
    entries: [{
      id: "entry_zhipu",
      title: "智谱AI",
      type: "公司",
      status: "已发布",
      summary: "智谱AI 是大模型公司。",
      companyIntro: "智谱AI 是大模型公司，已提交招股说明书。",
      companyAliases: [],
      sections: { 公司简介: "智谱AI 是大模型公司。", 财务与经营数据: "招股说明书披露了公司历史财务数据。" },
      sourceIds: ["src_prospectus"],
      tags: ["公司"],
      versions: []
    }],
    sources: [{
      id: "src_prospectus",
      title: "智谱AI 招股说明书",
      type: "上传文件",
      parsedText: "智谱AI 招股说明书披露公司业务、股权结构、历史财务数据和风险因素。",
      usedBy: ["entry_zhipu"]
    }, {
      id: "src_new",
      title: "智谱 公开资料",
      type: "互联网检索资料",
      parsedText: "智谱发布新一代模型服务，继续推进大模型商业化。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "智谱",
      type: "公司",
      summary: "智谱发布新一代模型服务。",
      companyIntro: "智谱发布新一代模型服务，继续推进大模型商业化。",
      sections: { 公司简介: "智谱发布新一代模型服务。" },
      sourceIds: ["src_new"],
      tags: ["公司"],
      createdAt: "2026-06-17"
    }],
    pipeline: []
  };
  const service = createApprovalService({
    getState: () => state,
    setState: (next) => { state = next; },
    now: () => "2026-06-17T00:00:00.000Z",
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.equal(result.entryId, "entry_zhipu");
  assert.equal(state.entries.filter((entry) => entry.type === "公司").length, 1);
  const companyEntry = state.entries.find((entry) => entry.id === "entry_zhipu");
  assert.equal(companyEntry.title, "智谱AI");
  assert.deepEqual(companyEntry.sourceIds, ["src_prospectus", "src_new"]);
  assert.match(companyEntry.sections.财务与经营数据, /招股说明书/);
  assert.equal(state.entries.some((entry) => entry.type === "人物" && entry.status === "已发布"), false);
});

test("approveDraft does not overwrite existing section with no-evidence draft value", async () => {
  let state = {
    entries: [{
      id: "entry1",
      title: "宇树机器人",
      type: "公司",
      status: "已发布",
      summary: "旧摘要",
      companyIntro: "旧介绍",
      companyIntroData: {},
      sections: {
        公司简介: "旧介绍",
        财务与经营数据: "招股说明书披露，2025 年 1-9 月公司实现营业收入 116,749.01 万元、扣非后净利润 43,061.23 万元。"
      },
      sourceIds: ["src_old"],
      tags: [],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "宇树科技公开资料",
      parsedText: "宇树科技公开资料。公司专注于高性能通用机器人研发、生产和销售，面向工业巡检、科研教育和消费级机器人场景提供四足机器人及人形机器人产品。创始团队长期从事机器人运动控制、机械设计和智能感知系统研发，公司已形成量产交付能力。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "宇树机器人",
      type: "公司",
      summary: "宇树科技是一家面向工业、科研和消费场景提供四足机器人及人形机器人产品的高性能通用机器人公司。",
      companyIntro: "宇树科技是一家面向工业、科研和消费场景提供四足机器人及人形机器人产品的高性能通用机器人公司，具备机器人运动控制、机械设计和智能感知系统研发能力。",
      sections: {
        公司简介: "宇树科技是一家面向工业、科研和消费场景提供四足机器人及人形机器人产品的高性能通用机器人公司。",
        产品与服务: "公司提供四足机器人、人形机器人及相关运动控制、机械结构和智能感知系统。",
        创始团队: "创始团队长期从事机器人运动控制、机械设计和智能感知系统研发。",
        财务与经营数据: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-17"
    }],
    pipeline: []
  };
  const service = createApprovalService({
    getState: () => state,
    setState: (next) => { state = next; },
    now: () => "2026-06-17T00:00:00.000Z",
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.match(state.entries[0].sections.财务与经营数据, /116,749\.01 万元/);
  assert.doesNotMatch(state.entries[0].sections.财务与经营数据, /当前来源未找到/);
});

test("approveDraft allows verified public page body even when source verification flag is stale", async () => {
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "松延动力公开资料",
      type: "互联网检索资料",
      requireSourceVerification: true,
      parsedText: "空白入库占位",
      summary: "松延动力是一家人形机器人公司。",
      publicPages: [{
        title: "松延动力公司介绍",
        url: "https://www.noetixrobotics.com/about-us",
        rawText: "松延动力是专注人形与仿生机器人研发的科技企业，核心团队来自清华大学、浙江大学等高校。"
      }],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "松延动力",
      type: "公司",
      summary: "松延动力是专注人形与仿生机器人研发的科技企业。",
      companyIntro: "松延动力是专注人形与仿生机器人研发的科技企业，核心团队来自清华大学、浙江大学等高校。",
      sections: {
        公司简介: "松延动力是专注人形与仿生机器人研发的科技企业。",
        创始团队: "核心团队来自清华大学、浙江大学等高校。"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-17"
    }],
    pipeline: []
  };
  const service = createApprovalService({
    getState: () => state,
    setState: (next) => { state = next; },
    now: () => "2026-06-17T00:00:00.000Z",
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].title, "松延动力");
  assert.equal(state.entries[0].sourceIds[0], "src1");
});

test("approveDraft stores stable entry ingest timestamp and preserves it on later updates", async () => {
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "月之暗面公开资料",
      parsedText: "月之暗面是一家大模型公司，提供 Kimi 智能助手等产品。",
      publicPages: [],
      usedBy: [],
      createdAt: "2026/6/22 14:17:39"
    }, {
      id: "src2",
      title: "月之暗面补充资料",
      parsedText: "月之暗面补充资料显示，公司持续迭代 Kimi 产品。",
      publicPages: [],
      usedBy: [],
      createdAt: "2026-06-22T15:01:41.716Z"
    }],
    drafts: [{
      id: "draft1",
      title: "月之暗面",
      type: "公司",
      summary: "月之暗面是一家大模型公司。",
      companyIntro: "月之暗面是一家大模型公司，提供 Kimi 智能助手等产品。",
      sections: { 公司简介: "月之暗面是一家大模型公司。" },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026/6/22 14:17:39"
    }],
    pipeline: []
  };
  const service = createApprovalService({
    getState: () => state,
    setState: (next) => { state = next; },
    now: () => "2026-06-22T15:01:41.716Z",
  });

  const first = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });
  assert.equal(first.ok, true);
  assert.equal(state.entries[0].createdAt, "2026-06-22T06:17:39.000Z");
  assert.equal(state.entries[0].ingestedAt, "2026-06-22T06:17:39.000Z");

  state.drafts.push({
    id: "draft2",
    title: "月之暗面",
    type: "公司",
    summary: "月之暗面是一家大模型公司。",
    companyIntro: "月之暗面是一家大模型公司，提供 Kimi 产品。",
    sections: { 公司简介: "月之暗面是一家大模型公司。" },
    sourceIds: ["src2"],
    tags: ["公司"],
    createdAt: "2026-06-22T15:01:41.716Z"
  });

  const second = await service.approveDraft({ draftId: "draft2", autoApproved: true, bypassQualityGate: true });
  assert.equal(second.ok, true);
  assert.equal(state.entries[0].createdAt, "2026-06-22T06:17:39.000Z");
  assert.equal(state.entries[0].ingestedAt, "2026-06-22T06:17:39.000Z");
  assert.equal(state.entries[0].updatedAt, "2026-06-22T15:01:41.716Z");
});
