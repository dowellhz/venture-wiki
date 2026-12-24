const { assertTextFragment } = require("./helpers/text-assertions.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../person/model/person-fact-model.js");

test("person fact model composes split builder normalizer and text extraction modules", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  for (const method of [
    "buildInternalEvidence",
    "buildFact",
    "mergeEvidence",
    "mergeFacts",
    "extractCandidateFactsFromText",
    "buildSectionsFromFacts",
    "updateProfileFromFacts"
  ]) {
    assert.equal(typeof model[method], "function", `${method} should be exposed by composed model`);
  }

  const sourceEntry = { id: "company_1", title: "蓝海智能" };
  const evidence = model.buildInternalEvidence({
    personId: "person_1",
    sourceEntry,
    claimPath: "companyIntroData.basicInfo.CEO",
    excerpt: "蓝海智能 CEO：张三"
  });
  const roleFact = model.buildFact({
    personId: "person_1",
    factType: "current_role",
    status: "accepted",
    value: {
      organization: "蓝海智能",
      companyEntryId: "company_1",
      role: "CEO",
      isCurrent: true
    },
    evidenceIds: [evidence.id]
  });
  const textResult = model.extractCandidateFactsFromText({
    personId: "person_1",
    text: "蓝海智能 · CEO · 当前任职",
    source: { sourceType: "career_profile", sourceName: "公开履历" },
    defaultStatus: "accepted"
  });
  const mergedFacts = model.mergeFacts([roleFact], textResult.facts);
  const entry = {
    id: "person_1",
    type: "人物",
    title: "张三",
    evidence: model.mergeEvidence([evidence], textResult.evidence),
    personFacts: mergedFacts,
    sections: {}
  };

  const sections = model.buildSectionsFromFacts(entry);
  const profile = model.updateProfileFromFacts({ ...entry, sections });

  assert.match(sections.当前任职, /蓝海智能 · CEO · 当前任职/);
  assert.deepEqual(profile.currentCompanies, ["蓝海智能"]);
});

test("person fact model only parses structured rows by default", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  const result = model.extractCandidateFactsFromText({
    personId: "person_1",
    text: [
      "Example Venture Capital · Partner · Jul 2012 - Present",
      "Jiangsu University · Bachelor · industry design · 1994 - 1998",
      "张三表示，企业 AI 数据平台会走向行业化。"
    ].join("\n"),
    source: { sourceType: "career_profile", sourceName: "公开履历", url: "https://example.com/profile/test" }
  });

  assert.equal(result.evidence.length, 1);
  assert.equal(result.facts.some((fact) => fact.factType === "current_role" && fact.status === "pending"), true);
  assert.equal(result.facts.some((fact) => fact.factType === "education"), true);
  assert.equal(result.facts.some((fact) => fact.factType === "opinion"), false);
});

test("person fact model accepts fact and rebuilds person sections", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });
  const fact = model.buildFact({
    personId: "person_1",
    factType: "work_experience",
    status: "pending",
    value: { organization: "蓝海智能", role: "CEO", period: "当前任职" },
    evidenceIds: ["evidence_1"]
  });

  const entry = model.applyFactDecision({
    id: "person_1",
    type: "人物",
    title: "张三",
    personFacts: [fact],
    sections: {}
  }, fact.id, { status: "accepted" });

  assert.equal(entry.personFacts[0].status, "accepted");
  assert.match(entry.sections.工作经历, /蓝海智能 · CEO · 当前任职/);
  assert.deepEqual(entry.personProfile.currentCompanies, ["蓝海智能"]);
  assert.deepEqual(entry.personProfile.workHistory.map((row) => ({ organization: row.organization, role: row.role })), [
    { organization: "蓝海智能", role: "CEO" }
  ]);
});

test("person fact model prefers career profile facts over media duplicates", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const mediaFact = model.buildFact({
    personId: "person_1",
    factType: "work_experience",
    status: "accepted",
    confidence: 0.8,
    value: {
      organization: "Zulution AI",
      role: "合伙人",
      period: "Feb 2024 - Mar 2025",
      sourceType: "media",
      sourceName: "转载文章",
      description: "媒体摘要"
    }
  });
  const profileFact = model.buildFact({
    personId: "person_1",
    factType: "work_experience",
    status: "accepted",
    confidence: 0.95,
    value: {
      organization: "Zulution AI",
      role: "合伙人",
      period: "Feb 2024 - Mar 2025",
      sourceType: "career_profile",
      sourceName: "公开履历",
      sourceUrl: "https://example.com/profile/test",
      description: "公开履历详细内容"
    }
  });

  const facts = model.mergeFacts([mediaFact], [profileFact]);

  assert.equal(facts.length, 1);
  assert.equal(facts[0].normalizedValue.sourceType, "career_profile");
  assert.equal(facts[0].normalizedValue.description, "公开履历详细内容");
  assert.equal(facts[0].confidence, 0.95);
});

test("person fact model builds structured person sections and keeps news out of work history", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const entry = {
    id: "person_1",
    type: "人物",
    title: "孙天祥",
    summary: "孙天祥现任 Analemma 创始人兼 CEO。",
    evidence: [{ id: "evidence_1", sourceType: "media", sourceName: "机器之心" }],
    personFacts: [
      model.buildFact({
        personId: "person_1",
        factType: "work_experience",
        status: "accepted",
        value: { organization: "Analemma", role: "创始人兼 CEO", period: "当前任职" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "work_experience",
        status: "accepted",
        value: { organization: "在新年之际，Analemma 将彻底揭秘完全由AI领衔的科研全流程", role: "2026年2月13日" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "news",
        status: "accepted",
        value: { title: "Analemma 发布 FARS 系统", url: "https://example.com/fars", sourceName: "机器之心" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "news",
        status: "accepted",
        value: { title: "Analemma 发布 FARS 系统", url: "https://example.com/fars?utm=1", sourceName: "机器之心" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "opinion",
        status: "accepted",
        value: { claim: "FARS 团队认为研究系统应遵循第一性原理", url: "https://example.com/opinion" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "opinion",
        status: "accepted",
        value: { claim: "FARS团队认为研究系统应遵循第一性原理", url: "https://mirror.example.com/opinion" },
        evidenceIds: ["evidence_2"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "education",
        status: "accepted",
        value: { school: "世界人工智能大会云帆奖、字节跳动奖学金、复旦大学", endDate: "5000" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "education",
        status: "accepted",
        value: { school: "复旦大学", degree: "博士", field: "计算机科学", period: "2019 – 2024", sourceType: "career_profile", sourceName: "公开履历", sourceUrl: "https://example.com/profile/test" },
        evidenceIds: ["evidence_profile"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "external_link",
        status: "accepted",
        value: { title: "Analemma 发布 FARS 系统", url: "https://example.com/fars" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "external_link",
        status: "accepted",
        value: { title: "Analemma 发布 FARS 系统", url: "https://example.com/fars?utm=1" },
        evidenceIds: ["evidence_2"]
      })
    ],
    sections: {
      公司基本信息: "公司名称：孙天祥",
      人物档案: "孙天祥现任 Analemma 创始人兼 CEO。",
      教育背景: "复旦大学 · 博士 · 自然语言处理 · 2024"
    }
  };

  const sections = model.buildSectionsFromFacts(entry);
  const profile = model.updateProfileFromFacts({ ...entry, sections });
  assert.equal(sections.公司基本信息, undefined);
  assert.equal(sections.人物档案, undefined);
  assert.equal(sections.教育背景, undefined);
  assert.match(sections.人物摘要, /孙天祥/);
  assert.match(sections.工作经历, /Analemma · 创始人兼 CEO · 当前任职/);
  assert.match(sections.教育经历, /复旦大学 · 博士 · 计算机科学 · 2019 – 2024/);
  assert.deepEqual(profile.educationHistory.map((row) => ({ school: row.school, degree: row.degree, field: row.field, period: row.period })), [
    { school: "复旦大学", degree: "博士", field: "计算机科学", period: "2019 – 2024" }
  ]);
  assert.doesNotMatch(sections.教育经历, /世界人工智能大会|5000/);
  assert.doesNotMatch(sections.工作经历, /科研全流程/);
  assert.doesNotMatch(sections["创业/项目经历"], /Analemma 发布 FARS 系统/);
  assertTextFragment(sections.相关新闻, "https://example.com/fars", false);
  assert.equal(sections.研究与成果, undefined);
  assert.equal(sections.发表观点, undefined);
  assert.equal((sections.公开链接.match(/Analemma 发布 FARS 系统/g) || []).length, 1);
  assertTextFragment(sections.公开链接, "https://example.com/opinion", false);
  assert.match(sections.来源备注, /机器之心/);
});
