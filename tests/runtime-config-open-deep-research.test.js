const { testEnv } = require("./helpers/env.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const {
  getOpenDeepResearchApiUrl,
  getOpenDeepResearchAssistantId,
  getOpenDeepResearchConfig,
  maskSecret,
  updateRuntimeEnvConfig
} = require("../shared/runtime-config.js");

function snapshotEnv(keys = []) {
  return Object.fromEntries(keys.map((key) => [key, testEnv[key]]));
}

function restoreEnv(snapshot = {}) {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) delete testEnv[key];
    else testEnv[key] = value;
  }
}
test("runtime open deep research config stays empty when env is empty", async () => {
  const previous = snapshotEnv(["OPEN_DEEP_RESEARCH_API_URL", "OPEN_DEEP_RESEARCH_ASSISTANT_ID", "OPEN_DEEP_RESEARCH_MODEL", "OPEN_DEEP_RESEARCH_SEARCH_API", "OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT"]);
  try {
    delete testEnv.OPEN_DEEP_RESEARCH_API_URL;
    delete testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID;
    delete testEnv.OPEN_DEEP_RESEARCH_MODEL;
    delete testEnv.OPEN_DEEP_RESEARCH_SEARCH_API;
    delete testEnv.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT;
    assert.equal(getOpenDeepResearchApiUrl(), "");
    assert.equal(getOpenDeepResearchAssistantId(), "Deep Researcher");
    assert.deepEqual({
      enabled: getOpenDeepResearchConfig().enabled,
      configured: getOpenDeepResearchConfig().configured,
      baseUrl: getOpenDeepResearchConfig().baseUrl,
      assistantId: getOpenDeepResearchConfig().assistantId,
      model: getOpenDeepResearchConfig().model,
      searchApi: getOpenDeepResearchConfig().searchApi,
      searchEndpoint: getOpenDeepResearchConfig().searchEndpoint
    }, {
      enabled: "0",
      configured: false,
      baseUrl: "",
      assistantId: "",
      model: "",
      searchApi: "",
      searchEndpoint: ""
    });

    testEnv.OPEN_DEEP_RESEARCH_API_URL = "";
    assert.equal(getOpenDeepResearchApiUrl(), "");
    assert.equal(getOpenDeepResearchConfig().baseUrl, "");
  } finally {
    restoreEnv(previous);
  }
});

test("runtime open deep research config saves blank url as blank", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-open-deep-research-blank-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv(["OPEN_DEEP_RESEARCH_API_URL", "OPEN_DEEP_RESEARCH_ASSISTANT_ID", "OPEN_DEEP_RESEARCH_MODEL", "OPEN_DEEP_RESEARCH_SEARCH_API", "OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT"]);
  try {
    await updateRuntimeEnvConfig(envFile, {
      openDeepResearch: {
        baseUrl: "",
        assistantId: "",
        model: "",
        searchApi: "",
        searchEndpoint: "",
        timeoutMinutes: "30",
        autoApprove: "0"
      }
    });

    const content = await readFile(envFile, "utf-8");
    assert.match(content, /^OPEN_DEEP_RESEARCH_API_URL=$/m);
    assert.match(content, /^OPEN_DEEP_RESEARCH_ASSISTANT_ID=$/m);
    assert.match(content, /^OPEN_DEEP_RESEARCH_MODEL=$/m);
    assert.match(content, /^OPEN_DEEP_RESEARCH_SEARCH_API=$/m);
    assert.match(content, /^OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT=$/m);
    assert.equal(testEnv.OPEN_DEEP_RESEARCH_API_URL, "");
    assert.equal(testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID, "");
    assert.equal(testEnv.OPEN_DEEP_RESEARCH_MODEL, "");
    assert.equal(testEnv.OPEN_DEEP_RESEARCH_SEARCH_API, "");
    assert.equal(testEnv.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT, "");
  } finally {
    restoreEnv(previous);
  }
});

test("runtime web search config keeps existing api key when submitted value is masked", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "enterprise-wiki-web-search-secret-"));
  const envFile = path.join(dir, ".env");
  const previous = snapshotEnv([
    "WEB_SEARCH_API_KEY",
    "WEB_SEARCH_PROVIDER",
    "WEB_SEARCH_BASE_URL"
  ]);
  try {
    testEnv.WEB_SEARCH_API_KEY = "fixture-bocha-credential";
    testEnv.WEB_SEARCH_PROVIDER = "bocha";
    await updateRuntimeEnvConfig(envFile, {
      webSearch: {
        provider: "bocha",
        baseUrl: "https://api.bochaai.com/v1/web-search",
        apiKey: maskSecret(testEnv.WEB_SEARCH_API_KEY)
      }
    });

    const content = await readFile(envFile, "utf-8");
    assert.match(content, /WEB_SEARCH_API_KEY=fixture-bocha-credential/);
    assert.doesNotMatch(content, /WEB_SEARCH_API_KEY=fixtur\.\.\.tial/);
  } finally {
    restoreEnv(previous);
  }
});
