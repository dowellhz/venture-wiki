const assert = require("node:assert/strict");
const test = require("node:test");

const { createChromiumSearchRuntimeSettings } = require("../browser-search/chromium-search-runtime-settings.js");

test("Chromium Search runtime settings normalize and apply hot updates", () => {
  const applied = [];
  const settings = createChromiumSearchRuntimeSettings({
    initialSettings: { maxResults: 200, defaultCategories: "general,invalid", defaultEngines: "bing,invalid,brave" },
    applySettings: (value) => applied.push(value)
  });
  assert.equal(settings.get().maxResults, 50);
  assert.equal(settings.get().defaultCategories, "general");
  assert.equal(settings.get().defaultEngines, "bing,brave");
  const updated = settings.update({ defaultLanguage: "en-US", timeoutMs: 500 });
  assert.equal(updated.defaultLanguage, "en-US");
  assert.equal(updated.timeoutMs, 1000);
  assert.equal(applied.length, 2);
});
