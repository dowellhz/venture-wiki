const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonFactAiCleanerService, buildCleanerMessages, parseJsonObject } = require("../person/services/person-fact-ai-cleaner-service.js");

test("person fact AI cleaner prompt defines strict row fields", () => {
  const messages = buildCleanerMessages({
    personName: "张三",
    companyName: "测试公司",
    facts: [{
      factType: "education",
      value: { school: "她拥有加州大学", degree: "本科" },
      evidenceIds: ["e1"]
    }],
    evidence: [{ id: "e1", excerpt: "她拥有加州大学圣地亚哥分校化学本科。" }]
  });
  const system = messages[0].content;

  assert.match(system, /education\.value\.school 只能是学校或教育机构名/);
  assert.match(system, /不能包含“他\/她拥有\/毕业于\/获得\/保送至\/攻读\/博士是\/年从\/从”等叙述/);
  assert.match(system, /属于任职或职称证据，不是 education/);
  assert.match(system, /多个教育阶段或多所学校/);
  assert.match(system, /A\/本科、B\/硕士、C\/博士/);
  assert.match(system, /current_role 表示当前身份/);
  assert.match(system, /不要再输出重复的当前 work_experience/);
  assert.match(system, /work_experience\.value\.organization 只能是机构名/);
  assert.match(system, /每个人输出 2-5 条/);
  assert.match(system, /60-90 个中文字符/);
  assert.match(system, /必须填写对应原文链接/);
});

test("person fact AI cleaner parses fenced json object", () => {
  assert.deepEqual(parseJsonObject("```json\n{\"facts\":[]}\n```"), { facts: [] });
});

test("person fact AI cleaner reuses a confirmed model checkpoint under the original budget", async () => {
  let calls = 0;
  let reserves = 0;
  const context = {
    radarBusinessTaskId: "original-radar-task",
    modelCallOutputTokenLimit: 128,
    modelCallBudget: {
      reserve: async () => { reserves += 1; return { ok: true, reservationId: "reservation" }; },
      settle: async () => ({ ok: true })
    },
    checkpointData: {},
    checkpoint: async patch => { context.checkpointData = { ...context.checkpointData, ...structuredClone(patch) }; return { ok: true }; }
  };
  const cleaner = createPersonFactAiCleanerService({
    getModelConfig: () => ({ apiKey: "test", baseUrl: "https://model.test", model: "test-model" }),
    fetchImpl: async () => { calls += 1; return { ok: true, json: async () => ({ usage: { total_tokens: 4 }, choices: [{ message: {
      content: JSON.stringify({ facts: [{ factType: "profile", value: { summary: "负责人" }, evidenceIds: ["e1"], confidence: 0.9 }] })
    } }] }) }; },
    appendAuditEvent: async () => {}
  });
  const input = { personId: "person", personName: "张三", companyName: "测试公司", facts: [],
    evidence: [{ id: "e1", excerpt: "张三是测试公司负责人。" }], context };
  assert.equal((await cleaner.cleanFacts(input)).length, 1);
  assert.equal((await cleaner.cleanFacts(input)).length, 1);
  assert.equal(calls, 1);
  assert.equal(reserves, 1);
  assert.equal(context.checkpointData.personFactCleanModel.completedStages.includes("cleaned"), true);
});

test("person fact AI cleaner can add structured education facts from evidence", async () => {
  const cleaner = createPersonFactAiCleanerService({
    getModelConfig: () => ({ apiKey: "test", baseUrl: "https://model.test", model: "test-model" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              facts: [
                { factType: "education", value: { school: "重庆邮电大学", degree: "本科" }, evidenceIds: ["e1"], confidence: 0.86 },
                { factType: "education", value: { school: "中国科学院大学", degree: "硕士" }, evidenceIds: ["e1"], confidence: 0.86 },
                { factType: "education", value: { school: "香港中文大学", degree: "博士" }, evidenceIds: ["e1"], confidence: 0.86 },
                { factType: "education", value: { school: "年先后在重庆邮电大学", degree: "本科", field: "、中国科学院大学和香港中文大学完成" }, evidenceIds: ["e1"], confidence: 0.86 }
              ]
            })
          }
        }]
      })
    }),
    appendAuditEvent: async () => {}
  });

  const facts = await cleaner.cleanFacts({
    personId: "person_lu",
    personName: "卢策吾",
    companyName: "穹彻智能",
    facts: [],
    evidence: [{
      id: "e1",
      excerpt: "2006年至2013年先后在重庆邮电大学、中国科学院大学和香港中文大学完成本科、硕士及博士阶段的学习。"
    }]
  });

  assert.deepEqual(facts.map((fact) => fact.normalizedValue.school), ["重庆邮电大学", "中国科学院大学", "香港中文大学"]);
  assert.deepEqual(facts.map((fact) => fact.normalizedValue.degree), ["本科", "硕士", "博士"]);
  assert.equal(facts.every((fact) => fact.personId === "person_lu"), true);
});

test("person fact AI cleaner rejects academic title text as education", async () => {
  const cleaner = createPersonFactAiCleanerService({
    getModelConfig: () => ({ apiKey: "test", baseUrl: "https://model.test", model: "test-model" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              facts: [
                {
                  factType: "education",
                  value: { school: "王亚平博士是江苏大学", degree: "硕士", field: "副教授、" },
                  evidenceIds: ["e1"],
                  confidence: 0.74
                }
              ]
            })
          }
        }]
      })
    }),
    appendAuditEvent: async () => {}
  });

  const facts = await cleaner.cleanFacts({
    personId: "person_wang",
    personName: "王亚平",
    companyName: "英钠新能源",
    facts: [],
    evidence: [{
      id: "e1",
      excerpt: "王亚平博士是江苏大学副教授、硕士生导师，拥有博士学历。"
    }]
  });

  assert.equal(facts.some((fact) => fact.factType === "education"), false);
});

test("person fact AI cleaner rejects year-from fragments as education school", async () => {
  const cleaner = createPersonFactAiCleanerService({
    getModelConfig: () => ({ apiKey: "test", baseUrl: "https://model.test", model: "test-model" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              facts: [
                {
                  factType: "education",
                  value: { school: "年从清华大学", degree: "博士", field: "计算机系工学" },
                  evidenceIds: ["e1"],
                  confidence: 0.8
                }
              ]
            })
          }
        }]
      })
    }),
    appendAuditEvent: async () => {}
  });

  const facts = await cleaner.cleanFacts({
    personId: "person_yuan",
    personName: "袁进辉",
    facts: [],
    evidence: [{ id: "e1", excerpt: "袁进辉早年从清华大学计算机系工学博士毕业。" }]
  });

  assert.equal(facts.some((fact) => fact.factType === "education"), false);
});

test("person fact AI cleaner rejects current-role company aliases and headline fragments", async () => {
  const cleaner = createPersonFactAiCleanerService({
    getModelConfig: () => ({ apiKey: "test", baseUrl: "https://model.test", model: "test-model" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              facts: [
                {
                  factType: "current_role",
                  value: {
                    rawOrganization: "章鱼动力（SynapX）",
                    canonicalOrganization: "章鱼动力",
                    organizationType: "company",
                    organization: "章鱼动力",
                    role: "创始人兼CEO",
                    matchesContextCompany: true,
                    sourceType: "media"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                },
                {
                  factType: "current_role",
                  value: {
                    rawOrganization: "SynapX",
                    canonicalOrganization: "SynapX",
                    organizationType: "alias",
                    organization: "SynapX",
                    role: "创始人兼CEO",
                    matchesContextCompany: false,
                    sourceType: "media"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                },
                {
                  factType: "current_role",
                  value: {
                    rawOrganization: "章鱼动力提出世界模型三阶段演进路线",
                    canonicalOrganization: "",
                    organizationType: "headline",
                    organization: "章鱼动力提出世界模型三阶段演进路线",
                    role: "创始人兼CEO",
                    matchesContextCompany: false,
                    sourceType: "media"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                }
              ]
            })
          }
        }]
      })
    }),
    appendAuditEvent: async () => {}
  });

  const facts = await cleaner.cleanFacts({
    personId: "person_du",
    personName: "都大龙",
    companyName: "章鱼动力",
    facts: [],
    evidence: [{ id: "e1", excerpt: "都大龙现任章鱼动力创始人兼CEO，章鱼动力（SynapX）提出世界模型三阶段演进路线。" }]
  });

  const accepted = facts.filter((fact) => fact.status === "accepted");
  const rejected = facts.filter((fact) => fact.status === "rejected");
  assert.deepEqual(accepted.map((fact) => fact.normalizedValue.organization), ["章鱼动力"]);
  assert.deepEqual(accepted.map((fact) => fact.normalizedValue.resolvedCompanyName), ["章鱼动力"]);
  assert.deepEqual(rejected.map((fact) => fact.normalizedValue.organization), ["", ""]);
  assert.deepEqual(rejected.map((fact) => fact.normalizedValue.rawOrganization), ["SynapX", "章鱼动力提出世界模型三阶段演进路线"]);
  assert.deepEqual(rejected.map((fact) => fact.normalizedValue.entityResolutionStatus), ["rejected", "rejected"]);
});

test("person fact AI cleaner rejects long copied opinion text", async () => {
  const cleaner = createPersonFactAiCleanerService({
    getModelConfig: () => ({ apiKey: "test", baseUrl: "https://model.test", model: "test-model" }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              facts: [
                {
                  factType: "opinion",
                  value: {
                    summary: "《中国经营报》：我们还看到，自创立以来，地平线跟大多数科技公司不一样，不采用激烈竞争模式，这样会不会错失一些机会？",
                    url: "https://example.com/interview"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                },
                {
                  factType: "opinion",
                  value: {
                    summary: "地平线坚持持续研发投入。",
                    url: "https://example.com/interview"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                },
                {
                  factType: "opinion",
                  value: {
                    summary: "AI要理解因果。",
                    url: "https://example.com/short"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                },
                {
                  factType: "opinion",
                  value: {
                    summary: "丁利华认为lncRNA药物有望开创全新RNA疗法时代，解决未满足需求，并计划推进多个PCC和IIT研究。",
                    url: "https://example.com/interview"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                },
                {
                  factType: "opinion",
                  value: {
                    summary: "丁利华指出核酸药物研发的创新机会首先在于肝外递送技术的创新，这将大大拓展核酸药物针对的疾病范围，凌泰氪生物正通过优化全新肿瘤递送平台，致力于解决肝外递送难题，为核酸药物应用开辟新空间。",
                    url: "https://example.com/long"
                  },
                  evidenceIds: ["e1"],
                  confidence: 0.9
                }
              ]
            })
          }
        }]
      })
    }),
    appendAuditEvent: async () => {}
  });

  const facts = await cleaner.cleanFacts({
    personName: "余凯",
    companyName: "地平线智能",
    facts: [{ id: "f1", factType: "opinion", value: { summary: "raw" }, evidenceIds: ["e1"] }],
    evidence: [{ id: "e1", url: "https://example.com/interview" }]
  });

  assert.equal(facts.length, 1);
  assert.equal(facts[0].normalizedValue.summary, "丁利华认为lncRNA药物有望开创全新RNA疗法时代，解决未满足需求，并计划推进多个PCC和IIT研究。");
  assert.equal(facts[0].normalizedValue.url || facts[0].normalizedValue.sourceUrl, "https://example.com/interview");
});
