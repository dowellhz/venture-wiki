const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { FRONTEND_SHELL_SCRIPTS } = require("../frontend/frontend-shell-script-manifest.js");
const personApiClientFactory = require("../frontend/person/person-api-client.js");
const personEnrichmentActionsFactory = require("../frontend/person/person-enrichment-actions.js");
const personDetailViewFactory = require("../frontend/person-detail-view.js");
const personFactModelFactory = require("../person/model/person-fact-model.js");

test("person fact browser globals load in shell manifest order", () => {
  const rootDir = path.resolve(__dirname, "..");
  const scriptPaths = FRONTEND_SHELL_SCRIPTS
    .map((script) => script.replace(/^\.\//, "").split("?")[0])
    .filter((scriptPath) => (
      /^person\/model\/person-fact-.*\.js$/.test(scriptPath)
      || scriptPath === "person/person-role-normalizer.js"
    ));
  const modelIndex = scriptPaths.indexOf("person/model/person-fact-model.js");
  for (const dependency of [
    "person/person-role-normalizer.js",
    "person/model/person-fact-normalizer.js",
    "person/model/person-fact-profile.js",
    "person/model/person-fact-sections.js",
    "person/model/person-fact-text-extraction.js",
    "person/model/person-fact-builder.js"
  ]) {
    assert.ok(scriptPaths.indexOf(dependency) >= 0, `${dependency} must be loaded`);
    assert.ok(scriptPaths.indexOf(dependency) < modelIndex, `${dependency} must load before person-fact-model.js`);
  }

  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const scriptPath of scriptPaths) {
    const source = fs.readFileSync(path.join(rootDir, scriptPath), "utf8");
    vm.runInContext(source, sandbox, { filename: scriptPath });
  }

  const model = sandbox.WikiPersonFactModel.create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const fact = model.buildFact({
    personId: "person_1",
    factType: "current_role",
    status: "accepted",
    value: { organization: "蓝海智能", role: "CEO", isCurrent: true }
  });
  const sections = model.buildSectionsFromFacts({
    id: "person_1",
    type: "人物",
    title: "张三",
    personFacts: [fact],
    sections: {}
  });

  assert.match(sections.当前任职, /蓝海智能 · CEO · 当前任职/);
});

test("person detail view localizes history text and compacts periods", () => {
  const view = personDetailViewFactory.create();

  assert.equal(view.localizePersonHistoryText("Founder & CEO, Shanghai, China"), "创始人兼 CEO, 中国上海");
  assert.equal(view.localizePersonHistoryText("PhD in Computer Science"), "博士 in 计算机科学");
  assert.equal(view.compactPersonFactPeriod({ startDate: "2020", endDate: "", isCurrent: true }), "2020 - 至今");
});

test("person detail view renders history panels with sources", () => {
  const view = personDetailViewFactory.create();

  const html = view.renderPersonHistoryPanel("工作经历", [{
    organization: "上海人工智能实验室",
    role: "研究员",
    period: "2020 - 至今",
    description: "负责模型研发\n带领团队",
    sourceUrl: "https://example.com/profile",
    sourceName: "公开资料"
  }]);

  assert.match(html, /person-history-panel/);
  assert.match(html, /上海人工智能实验室/);
  assert.match(html, /负责模型研发<br>带领团队/);
  assert.match(html, /href="https:\/\/example\.com\/profile"/);
  assert.match(view.renderPersonHistoryPanel("教育经历", []), /待补充/);
});

test("person api client decides facts through person endpoint", async () => {
  const calls = [];
  const client = personApiClientFactory.create({
    apiClient: {
      postJson: async (path, payload) => {
        calls.push({ path, payload });
        return { ok: true };
      }
    }
  });

  await client.decideFact("person_1", "fact_1", "accept", { actor: "当前用户" });

  assert.equal(calls[0].path, "/api/persons/person_1/facts/fact_1/accept");
  assert.deepEqual(calls[0].payload, { actor: "当前用户" });
});

test("person enrichment actions can build local search clues without company", async () => {
  let currentState = {
    entries: [{ id: "person_1", type: "人物", title: "张三", personProfile: {} }]
  };
  let rendered = false;
  const routeCalls = [];
  const actions = personEnrichmentActionsFactory.create({
    getState: () => currentState,
    entries: () => currentState.entries,
    setState: (next) => { currentState = next; },
    saveState: () => {},
    appViewModel: {
      selectPublishedEntryRoute: (entryId, fallbackType) => routeCalls.push([entryId, fallbackType])
    },
    render: () => { rendered = true; },
    findEntry: (entryId) => currentState.entries.find((entry) => entry.id === entryId),
    personFactModel: {
      normalizeEvidence: (evidence) => evidence,
      mergeEvidence: (existing, next) => [...existing, ...next],
      mergeFacts: (existing, next) => [...existing, ...next]
    },
    id: (prefix) => `${prefix}_stable`,
    now: () => "2026-06-27T00:00:00.000Z"
  });

  const result = await actions.runPersonEnrichment("person_1", { mode: "search" });

  assert.equal(rendered, true);
  assert.deepEqual(routeCalls, [["person_1", "人物"]]);
  assert.equal(result.evidence.some((item) => item.title === '"张三" 简介'), true);
  assert.equal(currentState.entries[0].personProfile.dataStatus, "enriched");
});

test("person enrichment actions apply the shared quality gate in local mode", async () => {
  let currentState = {
    entries: [{
      id: "person_manual",
      type: "人物",
      title: "周七",
      personProfile: { currentCompanies: ["远山科技"] },
      personFacts: [],
      evidence: []
    }]
  };
  const model = personFactModelFactory.create({
    now: () => "2026-06-27T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const actions = personEnrichmentActionsFactory.create({
    getState: () => currentState,
    entries: () => currentState.entries,
    setState: (next) => { currentState = next; },
    saveState: () => {},
    render: () => {},
    findEntry: (entryId) => currentState.entries.find((entry) => entry.id === entryId),
    personFactModel: model,
    now: () => "2026-06-27T00:00:00.000Z"
  });

  const result = await actions.runPersonEnrichment("person_manual", {
    mode: "manual_url",
    url: "https://example.com/zhouqi",
    text: "远山科技 · CEO · 当前任职",
    title: "周七个人简介"
  });

  assert.equal(result.facts[0].status, "accepted");
  assert.equal(currentState.entries[0].personFacts.some((fact) => fact.status === "pending"), false);
  assert.equal(currentState.entries[0].evidence[0].url, "https://example.com/zhouqi");
});
