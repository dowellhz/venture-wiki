const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildBasicInfoMessages,
  createProfileBasicInfoAiService,
  normalizeBasicInfo,
  recordBasicInfoCitationMappings
} = require("../us-company/profile-basic-info-ai-service.js");

function parseJsonObject(content = "") {
  const text = String(content || "").trim();
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}

test("US profile basic info AI service builds strict basic info prompt", () => {
  const messages = buildBasicInfoMessages({
    title: "Acme AI",
    material: { title: "Acme source" },
    modelInput: "Acme AI CEO is Jane Doe.",
    sourcePriorityText: "official first",
    buildSystemPrompt: () => "system prompt"
  });

  assert.match(messages[0].content, /只抽取公司基本信息/);
  assert.match(messages[0].content, /CEO 字段只能写一个人的姓名/);
  assert.match(messages[1].content, /指定公司名称：Acme AI/);
  assert.match(messages[1].content, /official first/);
});

test("US profile basic info citations map each field to an original source", () => {
  const context = {};
  recordBasicInfoCitationMappings(context, {
    CEO: ["[S1]"],
    总部地址: "[S2]"
  }, {
    sources: [
      { id: "s1", url: "https://acme.test/team" },
      { id: "s2", url: "https://acme.test/about" }
    ]
  });
  assert.deepEqual(context.translationCitationMappings.map((item) => ({
    fieldName: item.fieldName,
    sourceId: item.sourceId,
    sourceUrl: item.sourceUrl
  })), [{ fieldName: "CEO", sourceId: "s1", sourceUrl: "https://acme.test/team" }, {
    fieldName: "总部地址", sourceId: "s2", sourceUrl: "https://acme.test/about"
  }]);
  assert.equal(recordBasicInfoCitationMappings(context, [], {}), undefined);
});

test("US profile basic info AI service normalizes non-empty basic info fields", () => {
  assert.deepEqual(normalizeBasicInfo({
    basicInfo: {
      公司名称: "Acme AI",
      CEO: "Jane Doe",
      所属行业: ""
    }
  }), {
    公司名称: "Acme AI",
    CEO: "Jane Doe"
  });
  assert.deepEqual(normalizeBasicInfo({ basicInfo: [] }), {});
  assert.deepEqual(normalizeBasicInfo({ basicInfo: { 公司阶段: "clinical stage" } }), {});
  assert.deepEqual(normalizeBasicInfo({ basicInfo: { 公司阶段: "Series C" } }), { 公司阶段: "C轮" });
});

test("US profile basic info AI service calls model and records usage", async () => {
  const requests = [];
  const usage = [];
  const progress = [];
  const service = createProfileBasicInfoAiService({
    appendAuditEvent: async () => {},
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    modelRequestUrl: (config) => `${config.baseUrl}/chat/completions`,
    parseJsonObject,
    readRuntimeEnv: () => "",
    recordUsage: async (_appendAuditEvent, detail) => usage.push(detail),
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({
          usage: { total_tokens: 18 },
          choices: [{
            message: {
              content: JSON.stringify({
                basicInfo: {
                  公司名称: "Acme AI",
                  CEO: "Jane Doe",
                  所属行业: ""
                }
              })
            }
          }]
        })
      };
    }
  });

  const result = await service.callCompanyBasicInfoModel({
    title: "Acme AI",
    material: { title: "Acme source" },
    context: { reportProgress: (event) => progress.push(event) },
    config: { baseUrl: "https://api.example.com", model: "deepseek-v4-pro" },
    apiKey: "test-key",
    modelInput: "Acme AI CEO is Jane Doe.",
    sourcePriorityText: "official first",
    buildSystemPrompt: () => "system prompt"
  });

  assert.deepEqual(result, { 公司名称: "Acme AI", CEO: "Jane Doe" });
  assert.equal(requests[0].response_format.type, "json_object");
  assert.equal(usage[0].operation, "basic_info");
  assert.equal(progress[0].field, "公司基本信息");
});
