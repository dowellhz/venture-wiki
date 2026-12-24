const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService, computeLintFindings, buildFindingResearchMaterial, dirtySourceScore } = require("../quality/wiki-lint-service.js");


test("dirtySourceScore does not flag long factual product paragraphs as navigation", () => {
  const paragraph = "千寻智能成立于2024年，专注于具身智能机器人研发，核心产品包括VLA模型Spirit系列和人形机器人Moz1，已在动力电池产线、物流仓储和商用服务场景完成落地，产品能力覆盖机器人感知、规划、控制和跨模态交互，并持续推进技术研发和商业化合作。";

  assert.equal(dirtySourceScore({ parsedText: paragraph }).score, 0);
  assert.ok(dirtySourceScore({
    parsedText: "新浪首页 新闻 体育 财经 娱乐 科技 博客 图片 专栏 更多 汽车 教育 时尚 女性 星座 健康 房产 历史 视频 收藏 育儿 读书 佛学 游戏 旅游 邮箱 导航 移动客户端 新浪微博 新浪新闻 新浪财经".repeat(2)
  }).score >= 1);
});

test("buildFindingResearchMaterial preserves entry context and gap message", () => {
  const material = buildFindingResearchMaterial({
    finding: {
      id: "lint1",
      category: "thin_ceo_profile",
      message: "CEO 内容缺少姓名、教育背景、过往履历等可读结构。"
    },
    entry: {
      title: "测试公司",
      summary: "测试公司做企业服务。",
      companyIntro: "测试公司成立于2020年。",
      sections: { CEO: "王某，CEO。" }
    }
  });

  assert.equal(material.companyName, "测试公司");
  assert.equal(material.sourceType, "互联网检索资料");
  assert.match(material.title, /CEO补检索/);
  assert.match(material.text, /现有条目数据/);
  assert.match(material.text, /王某，CEO/);
  assert.match(material.text, /CEO 内容缺少姓名/);
});

test("lint normalizes candidates, detects company gaps and stale claims", () => {
  const findings = computeLintFindings({
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      status: "已发布",
      updatedAt: "2025-01-01T00:00:00.000Z",
      summary: "测试公司目前提供企业服务。",
      companyIntro: "测试公司目前提供企业服务。",
      sections: { 公司简介: "测试公司目前提供企业服务。" },
      sourceIds: ["src1"]
    }],
    sources: [{ id: "src1", title: "来源", parsedText: "测试公司目前提供企业服务。" }]
  }, {
    cleanPublicPageText: (value) => String(value || ""),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  assert.ok(findings.some((finding) => finding.category === "company_field_gap"));
  assert.ok(findings.some((finding) => finding.category === "stale_claim"));
  assert.equal(findings.every((finding) => finding.candidates.length >= 1), true);
  assert.equal(findings.every((finding) => finding.candidates.filter((candidate) => candidate.recommended).length === 1), true);
});

test("lint treats explicit core team text as satisfying CEO founding-team gap", () => {
  const findings = computeLintFindings({
    entries: [{
      id: "entry1",
      title: "光擎源",
      type: "公司",
      status: "已发布",
      summary: "光擎源提供芯片间数据传输服务。",
      companyIntro: "3. 创始团队\n由复旦大学田朋飞教授团队与北京大学沈波教授团队联合孵化，核心团队由资深工程师和科学家组成。",
      sections: {
        创始团队: "由复旦大学田朋飞教授团队与北京大学沈波教授团队联合孵化，核心团队由资深工程师和科学家组成。",
        核心业务: "光互连解决方案。"
      },
      sourceIds: ["src1"]
    }],
    sources: [{ id: "src1", title: "来源", parsedText: "光擎源核心团队由资深工程师和科学家组成。" }]
  }, {
    cleanPublicPageText: (value) => String(value || ""),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const gap = findings.find((finding) => finding.category === "company_field_gap");
  assert.equal(gap?.detail?.missingFields?.includes("CEO/创始团队"), false);
});

test("detects contradictions relations previews and consumed sources", async () => {
  let counter = 0;
  let state = {
    entries: [{
      id: "entry1",
      title: "冲突测试公司",
      type: "公司",
      status: "已发布",
      updatedAt: "2026-06-01T00:00:00.000Z",
      summary: "冲突测试公司成立于2020年。",
      companyIntro: "冲突测试公司成立于2020年，CEO张三。",
      sections: { 公司简介: "冲突测试公司成立于2020年。" },
      sourceIds: ["src1"]
    }, {
      id: "entry2",
      title: "行业条目",
      type: "行业",
      status: "已发布",
      summary: "行业说明。",
      sections: {},
      sourceIds: []
    }],
    drafts: [],
    sources: [{ id: "src1", title: "来源", createdAt: "2026-06-01T00:00:00.000Z", parsedText: "冲突测试公司成立于2021年，CEO李四。" }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    cleanPublicPageText: (value) => String(value || ""),
    aiReviewService: {
      reviewCompanyFactConflicts: async () => [{
        entryId: "entry1",
        hasConflict: true,
        conflicts: [{
          field: "成立时间",
          entryFact: "成立于2020年",
          sourceFact: "成立于2021年",
          sourceId: "src1",
          reason: "条目和来源对成立年份给出不同明确年份。",
          severity: "error"
        }]
      }]
    },
    relationSnapshotService: {
      readLintRelationSnapshot: async () => ({
        available: true,
        revision: "lint_rel_1",
        byEntryId: {
          entry1: {
            activeRelationCount: 0,
            factCount: 0,
            editorialCount: 0,
            broken: [],
            stale: [],
            strongCandidates: [{ id: "candidate_1", targetEntryId: "entry2" }]
          },
          entry2: {
            activeRelationCount: 0,
            factCount: 0,
            editorialCount: 0,
            broken: [],
            stale: [],
            strongCandidates: []
          }
        }
      })
    },
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  await service.runLint({ autoApply: false, force: true });

  assert.ok(state.lintFindings.some((finding) => finding.category === "cross_page_contradiction"));
  assert.ok(state.lintFindings.some((finding) => finding.category === "missing_xref"));
  assert.ok(state.lintFindings.some((finding) => finding.category === "orphan_content"));
  const finding = state.lintFindings.find((item) => item.category === "cross_page_contradiction");
  assert.ok(finding.detail.autoApplyCandidateIds);
  assert.ok(finding.preview.effects.length >= 1);
  assert.equal(state.sources[0].consumedAt, "2026-06-16T00:00:00.000Z");
  const preview = await service.applyFinding({ findingId: finding.id, previewOnly: true });
  assert.equal(preview.ok, true);
  assert.equal(preview.preview.candidateKind, "web_research");
});

test("wiki lint does not create semantic contradiction findings without AI review", async () => {
  let state = {
    entries: [{
      id: "entry1",
      title: "傲意科技",
      type: "公司",
      status: "已发布",
      summary: "傲意科技创始人兼CEO为倪华良。",
      companyIntro: "倪华良表示，公司将继续推进脑机接口产品。",
      sections: { CEO: "倪华良，创始人兼CEO。" },
      sourceIds: ["src1"]
    }],
    drafts: [],
    sources: [{
      id: "src1",
      title: "来源",
      parsedText: "傲意科技创始人倪华良表示，公司将推进产品研发；本轮融资由产业资本跟投。"
    }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    cleanPublicPageText: (value) => String(value || ""),
    id: (prefix) => `${prefix}_no_ai`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  await service.runLint({ autoApply: false, force: true });

  assert.equal(state.lintFindings.some((finding) => finding.category === "cross_page_contradiction"), false);
});
