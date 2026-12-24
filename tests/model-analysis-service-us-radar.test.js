const testEnv = {};
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createModelAnalysisService: createModelAnalysisServiceBase,

} = require("../ai/model-analysis-service.js");
const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");
const { createUsCompanyModelAnalysisCapabilities } = require("../us-company/public.js");

function createModelAnalysisService(options) {
  return createModelAnalysisServiceBase({ readRuntimeEnv: key => testEnv[key],
    ...options,
    createCompanyModelAnalysisCapabilities,
    createUsCompanyModelAnalysisCapabilities
  });
}

test("US radar normalizer asks AI for Chinese business summaries", async () => {
  const previousKey = testEnv.DEEPSEEK_API_KEY;
  testEnv.DEEPSEEK_API_KEY = "test-key";
  const previousFetch = global.fetch;
  let requestBody = null;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              nameEn: "Aseon Labs",
              oneLinerEn: "Building pitstops to clean and charge robotaxis",
              oneLinerZh: "Aseon Labs 是一家建设用于清洁和充电自动驾驶出租车服务站的美国创业公司。",
              descriptionZh: "Aseon Labs 面向自动驾驶出租车车队提供清洁、充电和检查服务站。",
              relevantSourceUrls: ["https://techcrunch.com/aseon-labs"],
              strongSourceUrls: ["https://techcrunch.com/aseon-labs"],
              confidence: 0.82
            })
          }
        }]
      })
    };
  };

  try {
    const service = createModelAnalysisService({
      createUsCompanyModelAnalysisCapabilities,
      getModelConfig: () => ({ baseUrl: "https://api.example.com", model: "deepseek-chat" }),
      appendAuditEvent: async () => {},
      buildSystemPrompt: () => "system prompt",
      buildModelInput: async () => "",
      analyzeLocally: () => ({}),
      normalizeResult: (result) => result,
      normalizeType: (type) => type,
      isAbortError: () => false,
      signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
    });

    const result = await service.normalizeUsCompanyRadarCandidate({
      id: "candidate_aseon",
      nameEn: "Aseon Labs"
    }, [{
      url: "https://techcrunch.com/aseon-labs",
      title: "Aseon Labs raises seed funding",
      rawText: "Aseon Labs is building pitstops to clean and charge robotaxis."
    }]);

    const systemMessage = requestBody.messages.find((message) => message.role === "system").content;
    assert.ok(systemMessage.includes("oneLinerZh"));
    assert.ok(systemMessage.includes("descriptionZh"));
    assert.ok(systemMessage.includes("Translate the business positioning into natural Chinese"));
    assert.ok(systemMessage.includes("Do not copy raw English phrases into Chinese sentences"));
    assert.equal(result.oneLinerZh, "Aseon Labs 是一家建设用于清洁和充电自动驾驶出租车服务站的美国创业公司。");
    assert.equal(result.descriptionZh, "Aseon Labs 面向自动驾驶出租车车队提供清洁、充电和检查服务站。");
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete testEnv.DEEPSEEK_API_KEY;
    else testEnv.DEEPSEEK_API_KEY = previousKey;
  }
});
