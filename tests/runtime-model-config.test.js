"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("../shared/runtime-config/model-config.js");

test("runtime model config normalizes profiles, aliases and secret masks", () => {
  assert.deepEqual(model.normalizeModelProfile(), {});
  assert.deepEqual(model.normalizeModelProfile({
    id: " custom ", provider: "openai", providerLabel: " OpenAI ", baseUrl: "https://api.test/v1",
    model: "gpt-x", apiKey: " secret ", apiFormat: " openai-compatible ", requiresApiKey: false
  }), {
    id: "custom", provider: "openai", providerLabel: "OpenAI", displayName: "OpenAI",
    baseUrl: "https://api.test/v1/chat/completions", model: "gpt-x", apiKey: "secret",
    apiFormat: "openai-compatible", requiresApiKey: false
  });
  assert.equal(model.normalizeModelName("deepseek", "deepseek-chat"), "deepseek-v4-flash");
  assert.equal(model.normalizeModelName("deepseek", "deepseek-flash"), "deepseek-flash");
  assert.equal(model.normalizeModelName("deepseek", ""), "deepseek-v4-flash");
  assert.equal(model.normalizeModelName("openai", " gpt-x "), "gpt-x");
  assert.equal(model.maskModelProfile({ id: "local", requiresApiKey: false }).apiKeyConfigured, true);
  assert.equal(model.maskModelProfile({ id: "remote", apiKey: "secret" }).apiKeyConfigured, true);
  assert.equal(model.maskModelProfile({ id: "remote" }).apiKeyMask, "未配置");
});

test("runtime model config parses profiles and finds provider aliases", () => {
  assert.deepEqual(model.parseProfiles("bad json"), []);
  assert.deepEqual(model.parseProfiles("{}"), []);
  const profiles = model.parseProfiles(JSON.stringify([
    { id: "one", provider: "openai", model: "gpt" },
    { id: "", provider: "invalid" }
  ]));
  assert.equal(profiles.length, 1);
  assert.equal(model.profilesFindByProvider(profiles, "openai").id, "one");
  assert.equal(model.profilesFindByProvider(profiles, "one").id, "one");
  assert.equal(model.profilesFindByProvider(profiles, "missing"), null);
});

test("runtime model config exposes safe editable/default/current configurations", () => {
  const defaults = model.getDefaultModelProfiles();
  assert.equal(defaults.length, 6);
  assert.equal(defaults.find(({ id }) => id === "ollama").requiresApiKey, false);
  const active = model.getActiveModelProfile();
  assert.equal(Object.hasOwn(active, "apiKey"), false);
  const secretActive = model.getActiveModelProfile({ includeSecret: true, role: "qa" });
  assert.equal(typeof secretActive.id, "string");
  const editable = model.getEditableModelProfiles();
  assert.equal(editable.options.length, 6);
  assert.equal(editable.profiles.every((profile) => !Object.hasOwn(profile, "apiKey")), true);
  const config = model.getModelConfig({ enabled: true }, "qa");
  assert.equal(config.role, "qa");
  assert.deepEqual(config.crawler, { enabled: true });
  assert.equal(Object.keys(config).includes("apiKey"), false);
  assert.equal(typeof config.apiKey, "string");
  assert.equal(model.getModelConfig("main").role, "main");
  assert.equal(model.getOpenDeepResearchAssistantId(" custom-assistant "), "custom-assistant");
  assert.notEqual(model.getOpenDeepResearchAssistantId(""), "");
});
