const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createResearchGraphService } = require("../report/research-graph-service.js");
const {
  createTestResearchGraphRuntimePort
} = require("./helpers/research-graph-runtime-port.js");

test("research graph generates knowledge candidates from company taxonomy and reports", async () => {
  const store = {
    isEnabled: () => true,
    readResearchGraphKnowledgeState: async () => null,
    writeResearchGraphKnowledgeState: async () => ({ ok: true, revision: 1 }),
    readCompanyDirectoryTaxonomy: async () => [
      { level1: "机器人", level2: ["人形机器人", "灵巧手"] }
    ],
    query: async () => ({
      rows: [{
        entry_id: "entry_humanoid",
        label: "人形机器人行业研究",
        normalized_key: "entry:entry_humanoid"
      }, {
        entry_id: "entry_hand",
        label: "灵巧手行业研究",
        normalized_key: "entry:entry_hand"
      }]
    })
  };
  const service = createResearchGraphService({ runtimePort: createTestResearchGraphRuntimePort(store) });

  const result = await service.getKnowledgeRelationCandidates({ limit: 10 });

  assert.equal(result.ok, true);
  assert(result.candidates.some((candidate) => candidate.from === "机器人" && candidate.to === "人形机器人"));
  assert.equal(result.candidates.some((candidate) => candidate.from === "机器人" && candidate.to === "灵巧手"), true);
  assert(result.candidates.every((candidate) => candidate.evidenceReports.length > 0));
});

test("research graph confirms candidate into dedicated knowledge state", async () => {
  const { service, readStoredKnowledge } = createKnowledgeFixture({
    taxonomy: [{ level1: "机器人", level2: ["人形机器人"] }],
    reports: [{ entry_id: "entry_humanoid", label: "人形机器人行业研究", normalized_key: "entry:entry_humanoid" }]
  });

  const result = await service.confirmKnowledgeRelationCandidate({
    from: "机器人",
    to: "人形机器人",
    relation: "contains",
    weight: 0.1,
    reason: "前端伪造的低质量理由"
  });
  const saved = readStoredKnowledge();

  assert.equal(result.ok, true);
  assert(saved.concepts.some((concept) => concept.name === "机器人"));
  assert(saved.concepts.some((concept) => concept.name === "人形机器人"));
  assert(saved.relations.some((relation) => relation.from === "机器人" && relation.to === "人形机器人"));
  assert.equal(saved.relations.find((relation) => relation.to === "人形机器人").reason, "人形机器人 是企业分类「机器人」下的二级领域，且已有行业研究报告命中该领域。");
  assert.notEqual(saved.relations.find((relation) => relation.to === "人形机器人").weight, 0.1);
});

test("research graph rejects forged knowledge candidates", async () => {
  const { service, readStoredKnowledge } = createKnowledgeFixture({
    taxonomy: [{ level1: "机器人", level2: ["人形机器人"] }],
    reports: [{ entry_id: "entry_humanoid", label: "人形机器人行业研究", normalized_key: "entry:entry_humanoid" }]
  });

  const result = await service.confirmKnowledgeRelationCandidate({
    from: "机器人",
    to: "不存在的方向",
    relation: "contains"
  });
  const saved = readStoredKnowledge();

  assert.equal(result.ok, false);
  assert.equal(saved.relations.some((relation) => relation.to === "不存在的方向"), false);
});

test("research graph candidates use latest knowledge config after confirmation", async () => {
  const { service } = createKnowledgeFixture({
    taxonomy: [{ level1: "AI 与智能化", level2: ["具身智能"] }],
    reports: [{ entry_id: "entry_embodied", label: "具身智能行业研究", normalized_key: "entry:entry_embodied" }]
  });

  const before = await service.getKnowledgeRelationCandidates({ limit: 10 });
  assert.equal(before.candidates.some((candidate) => candidate.from === "AI 与智能化" && candidate.to === "具身智能"), true);

  await service.confirmKnowledgeRelationCandidate({ from: "AI 与智能化", to: "具身智能", relation: "contains" });
  const after = await service.getKnowledgeRelationCandidates({ limit: 10 });

  assert.equal(after.candidates.some((candidate) => candidate.from === "AI 与智能化" && candidate.to === "具身智能"), false);
});

test("research graph keeps directed knowledge candidate keys", async () => {
  const { service } = createKnowledgeFixture({
    initialKnowledge: {
      concepts: [{ name: "AI 与智能化", terms: ["AI 与智能化"] }, { name: "具身智能", terms: ["具身智能"] }],
      relations: [{ from: "具身智能", to: "AI 与智能化", relation: "related", weight: 0.5, reason: "反向关系" }]
    },
    taxonomy: [{ level1: "AI 与智能化", level2: ["具身智能"] }],
    reports: [{ entry_id: "entry_embodied", label: "具身智能行业研究", normalized_key: "entry:entry_embodied" }]
  });

  const result = await service.getKnowledgeRelationCandidates({ limit: 10 });

  assert.equal(result.candidates.some((candidate) => candidate.from === "AI 与智能化" && candidate.to === "具身智能"), true);
});

test("research graph serializes concurrent knowledge confirmations", async () => {
  const { service, readStoredKnowledge } = createKnowledgeFixture({
    taxonomy: [{ level1: "机器人", level2: ["人形机器人", "灵巧手"] }],
    reports: [
      { entry_id: "entry_humanoid", label: "人形机器人行业研究", normalized_key: "entry:entry_humanoid" },
      { entry_id: "entry_hand", label: "灵巧手行业研究", normalized_key: "entry:entry_hand" }
    ]
  });

  const [humanoid, hand] = await Promise.all([
    service.confirmKnowledgeRelationCandidate({ from: "机器人", to: "人形机器人", relation: "contains" }),
    service.confirmKnowledgeRelationCandidate({ from: "机器人", to: "灵巧手", relation: "contains" })
  ]);
  const saved = readStoredKnowledge();

  assert.equal(humanoid.ok, true);
  assert.equal(hand.ok, true);
  assert.equal(saved.relations.some((relation) => relation.to === "人形机器人"), true);
  assert.equal(saved.relations.some((relation) => relation.to === "灵巧手"), true);
});

test("research graph ignores candidate and filters it from generated candidates", async () => {
  const { service, readStoredKnowledge } = createKnowledgeFixture({
    initialKnowledge: { concepts: [{ name: "机器人", terms: ["机器人"] }], relations: [] },
    taxonomy: [{ level1: "机器人", level2: ["人形机器人"] }],
    reports: [{ entry_id: "entry_humanoid", label: "人形机器人行业研究", normalized_key: "entry:entry_humanoid" }]
  });

  const ignored = await service.ignoreKnowledgeRelationCandidate({
    from: "机器人",
    to: "人形机器人",
    relation: "contains"
  });
  const result = await service.getKnowledgeRelationCandidates({ limit: 10 });
  const saved = readStoredKnowledge();

  assert.equal(ignored.ok, true);
  assert.equal(saved.ignoredCandidates[0].to, "人形机器人");
  assert.equal(result.candidates.some((candidate) => candidate.to === "人形机器人"), false);
});

test("research graph keeps confirmed knowledge after service restart through dedicated Postgres state", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "research-graph-knowledge-persistent-"));
  const knowledgeConfigPath = path.join(dir, "knowledge.json");
  const seed = { concepts: [{ name: "机器人", terms: ["机器人"] }], relations: [], ignoredCandidates: [] };
  fs.writeFileSync(knowledgeConfigPath, JSON.stringify(seed), "utf8");
  let knowledgeState = null;
  const taxonomy = [{ level1: "机器人", level2: ["人形机器人"] }];
  const reports = [{ entry_id: "entry_humanoid", label: "人形机器人行业研究", normalized_key: "entry:entry_humanoid" }];
  const store = {
    isEnabled: () => true,
    readCompanyDirectoryTaxonomy: async () => taxonomy,
    readResearchGraphKnowledgeState: async () => knowledgeState,
    writeResearchGraphKnowledgeState: async (knowledgeBase, { expectedRevision }) => {
      const currentRevision = knowledgeState?.revision || 0;
      if (expectedRevision !== currentRevision) {
        return { ok: false, code: "knowledge_revision_conflict", error: "conflict" };
      }
      knowledgeState = { knowledgeBase: structuredClone(knowledgeBase), revision: currentRevision + 1 };
      return { ok: true, ...knowledgeState };
    },
    query: async () => ({ rows: reports })
  };

  const firstService = createResearchGraphService({
    runtimePort: createTestResearchGraphRuntimePort(store),
    knowledgeConfigPath
  });
  const confirmed = await firstService.confirmKnowledgeRelationCandidate({
    from: "机器人",
    to: "人形机器人",
    relation: "contains"
  });
  const secondService = createResearchGraphService({
    runtimePort: createTestResearchGraphRuntimePort(store),
    knowledgeConfigPath
  });
  const candidatesAfterRestart = await secondService.getKnowledgeRelationCandidates({ limit: 10 });
  const unchangedSeed = JSON.parse(fs.readFileSync(knowledgeConfigPath, "utf8"));

  assert.equal(confirmed.ok, true);
  assert.equal(knowledgeState.knowledgeBase.relations[0].to, "人形机器人");
  assert.equal(unchangedSeed.relations.length, 0);
  assert.equal(candidatesAfterRestart.candidates.some((candidate) => candidate.to === "人形机器人"), false);
});

function createKnowledgeFixture({ initialKnowledge = { concepts: [], relations: [] }, taxonomy = [], reports = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "research-graph-knowledge-"));
  const knowledgeConfigPath = path.join(dir, "knowledge.json");
  fs.writeFileSync(knowledgeConfigPath, JSON.stringify(initialKnowledge), "utf8");
  let knowledgeState = null;
  const store = {
    isEnabled: () => true,
    readCompanyDirectoryTaxonomy: async () => taxonomy,
    readResearchGraphKnowledgeState: async () => knowledgeState,
    writeResearchGraphKnowledgeState: async (knowledgeBase, { expectedRevision }) => {
      const currentRevision = knowledgeState?.revision || 0;
      if (expectedRevision !== currentRevision) {
        return { ok: false, code: "knowledge_revision_conflict", error: "conflict" };
      }
      knowledgeState = { knowledgeBase: structuredClone(knowledgeBase), revision: currentRevision + 1 };
      return { ok: true, ...knowledgeState };
    },
    query: async () => ({ rows: reports })
  };
  return {
    service: createResearchGraphService({
      runtimePort: createTestResearchGraphRuntimePort(store),
      knowledgeConfigPath
    }),
    knowledgeConfigPath,
    readStoredKnowledge: () => knowledgeState?.knowledgeBase || initialKnowledge
  };
}
