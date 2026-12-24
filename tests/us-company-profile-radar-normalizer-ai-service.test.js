const assert = require("node:assert/strict");
const test = require("node:test");

const { testEnv } = require("./helpers/env.js");
const { createProfileRadarNormalizerAiService } = require("../us-company/profile-radar-normalizer-ai-service.js");

function parseJsonObject(content = "") {
  const text = String(content || "").trim();
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}

function createService({ fetchImpl, events = [], usage = [], getModelConfig, isAbortError = () => false } = {}) {
  return createProfileRadarNormalizerAiService({
    getModelConfig: getModelConfig || (() => ({
      apiKey: "test-key",
      baseUrl: "https://api.example.com",
      model: "deepseek-v4-pro"
    })),
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    isAbortError,
    modelRequestUrl: (config) => `${config.baseUrl}/chat/completions`,
    parseJsonObject,
    fetchImpl,
    readRuntimeEnv: (key) => ({
      DEEPSEEK_MODEL_MAX_ATTEMPTS: "1",
      DEEPSEEK_US_RADAR_NORMALIZE_TIMEOUT_MS: "500"
    })[key] || "",
    recordUsage: async (_appendAuditEvent, detail) => usage.push(detail)
  });
}

test("US profile radar normalizer service normalizes candidate with model result", async () => {
  const requests = [];
  const usage = [];
  const service = createService({
    usage,
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({
          usage: { total_tokens: 24 },
          choices: [{
            message: {
              content: JSON.stringify({
                nameEn: "Aseon Labs",
                oneLinerZh: "Aseon Labs 是一家建设自动驾驶出租车服务站的美国创业公司。",
                descriptionZh: "Aseon Labs 面向自动驾驶出租车车队提供清洁、充电和检查服务站。",
                relevantSourceUrls: ["https://techcrunch.com/aseon-labs"],
                confidence: 0.82
              })
            }
          }]
        })
      };
    }
  });

  const result = await service.normalizeUsCompanyRadarCandidate({
    id: "candidate_aseon",
    nameEn: "Aseon Labs"
  }, [{
    url: "https://techcrunch.com/aseon-labs",
    title: "Aseon Labs raises seed funding",
    rawText: "Aseon Labs is building pitstops to clean and charge robotaxis."
  }]);

  assert.equal(requests[0].temperature, 0);
  assert.match(requests[0].messages[0].content, /oneLinerZh/);
  assert.equal(result.oneLinerZh, "Aseon Labs 是一家建设自动驾驶出租车服务站的美国创业公司。");
  assert.equal(result.relevantSourceUrls[0], "https://techcrunch.com/aseon-labs");
  assert.equal(usage[0].operation, "us_company_radar_normalize");
});

test("US profile radar normalizer service skips candidates without usable hint", async () => {
  const service = createService({
    fetchImpl: async () => {
      throw new Error("should not fetch");
    }
  });

  const result = await service.normalizeUsCompanyRadarCandidate({});

  assert.equal(result, null);
});

test("US profile radar normalizer service audits non-abort failures", async () => {
  const previousAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "1";
  const events = [];
  const service = createService({
    events,
    fetchImpl: async () => ({ ok: false, status: 500 })
  });

  try {
    const result = await service.normalizeUsCompanyRadarCandidate({
      id: "candidate_fail",
      nameEn: "Fail AI"
    });

    assert.equal(result, null);
    const failed = events.find((event) => event.type === "us_company.radar.ai_normalize.failed");
    assert.ok(failed);
    assert.match(failed.detail.reason, /500/);
    assert.ok(events.some((event) => event.type === "model.request.issue"));
  } finally {
    if (previousAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousAttempts;
  }
});

test("US profile radar normalizer skips missing credentials and accepts alternate hints", async () => {
  let fetched = 0;
  const noKey = createService({
    getModelConfig: () => ({ requiresApiKey: true }), fetchImpl: async () => { fetched += 1; }
  });
  assert.equal(await noKey.normalizeUsCompanyRadarCandidate({ nameEn: "Acme" }), null);
  assert.equal(fetched, 0);

  const service = createService({
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ nameEn: "Acme", confidence: 0.5 }) } }] }) })
  });
  assert.equal((await service.normalizeUsCompanyRadarCandidate({ companyName: "Acme" })).nameEn, "Acme");
  assert.equal((await service.normalizeUsCompanyRadarCandidate({ sourceTitle: "Acme funding" })).nameEn, "Acme");
  assert.equal((await service.normalizeUsCompanyRadarCandidate({ sourceUrl: "https://acme.test" })).nameEn, "Acme");
});

test("US profile radar normalizer propagates caller and classifier abort errors", async () => {
  const abort = Object.assign(new Error("stop"), { name: "AbortError" });
  let service = createService({ fetchImpl: async () => { throw abort; }, isAbortError: (error) => error === abort });
  await assert.rejects(service.normalizeUsCompanyRadarCandidate({ nameEn: "Acme" }), (error) => error === abort);
  service = createService({ fetchImpl: async () => { throw new Error("network"); } });
  await assert.rejects(service.normalizeUsCompanyRadarCandidate({ nameEn: "Acme" }, [], { signal: { aborted: true } }), /network/);
});
