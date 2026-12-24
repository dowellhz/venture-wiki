const test = require("node:test");
const assert = require("node:assert/strict");

const utilityApi = require("../frontend/app-utility-controller.js");

test("app utility controller creates ids and timestamps", () => {
  const controller = utilityApi.create({
    nowIso: () => "2026-07-06T00:00:00.000Z",
    dateNow: () => 123456,
    random: () => 0.5
  });

  assert.equal(controller.id("entry"), "entry_2n9c_i");
  assert.equal(controller.now(), "2026-07-06T00:00:00.000Z");
});

test("app utility controller resolves api paths", () => {
  const withClient = utilityApi.create({ apiClient: { path: (path) => `/proxy${path}` } });
  const withoutClient = utilityApi.create({ apiBase: "http://127.0.0.1:1234" });

  assert.equal(withClient.apiPath("/api/state"), "/proxy/api/state");
  assert.equal(withoutClient.apiPath("/api/state"), "http://127.0.0.1:1234/api/state");
});

test("app utility controller reads text and checkbox inputs", () => {
  const inputs = {
    "#name": { value: "  示例创投  " },
    "#enabled": { type: "checkbox", checked: true }
  };
  const controller = utilityApi.create({ query: (selector) => inputs[selector] || null });

  assert.equal(controller.readInputValue("#name"), "示例创投");
  assert.equal(controller.readInputValue("#enabled"), "1");
  assert.equal(controller.readInputValue("#missing"), "");
});

test("app utility controller formats token counts", () => {
  const controller = utilityApi.create();

  assert.equal(controller.formatTokenCount(42), "42");
  assert.equal(controller.formatTokenCount(1500), "1.5K");
  assert.equal(controller.formatTokenCount(2500000), "2.5M");
});

test("app utility controller escapes css values with fallback", () => {
  const controller = utilityApi.create({ cssApi: null });

  assert.equal(controller.cssEscape('a"b\\c'), 'a\\"b\\\\c');
});
