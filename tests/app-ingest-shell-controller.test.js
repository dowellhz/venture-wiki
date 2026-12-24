const test = require("node:test");
const assert = require("node:assert/strict");

const ingestShellApi = require("../frontend/app-ingest-shell-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const templateInput = { value: "" };
  const controller = ingestShellApi.create({
    query: (selector) => selector === "#industryResearchTemplateInput" ? templateInput : null,
    ingestViewModel: {
      setPendingStage: (index, message) => calls.push(["setPendingStage", index, message]),
      failPending: (message, sanitize) => {
        calls.push(["failPending", message, sanitize(" raw ")]);
        return true;
      },
      selectedIndustryResearchTemplate: (value) => `selected:${value}`,
      industryResearchTemplateLabel: (value) => `label:${value}`
    },
    ingestSupportController: {
      sanitizeFailureMessage: (message) => message.trim(),
      cancelIngestPending: () => calls.push(["cancelIngestPending"]),
      rememberUploader: (name) => calls.push(["rememberUploader", name])
    },
    render: () => calls.push(["render"]),
    renderDrafts: () => calls.push(["renderDrafts"]),
    switchView: (view) => calls.push(["switchView", view]),
    ...overrides
  });
  return { controller, calls, templateInput };
}

test("app ingest shell updates pending stage and rerenders drafts", () => {
  const { controller, calls } = createController();

  controller.setPendingStage(2, "解析中");

  assert.deepEqual(calls, [["setPendingStage", 2, "解析中"], ["renderDrafts"]]);
});

test("app ingest shell switches to review after pending failure", () => {
  const { controller, calls } = createController();

  controller.failPending("失败");

  assert.deepEqual(calls, [
    ["failPending", "失败", "raw"],
    ["switchView", "review"],
    ["render"]
  ]);
});

test("app ingest shell skips failure side effects when state rejects it", () => {
  const { controller, calls } = createController({
    ingestViewModel: {
      setPendingStage: () => {},
      failPending: () => false,
      selectedIndustryResearchTemplate: (value) => value,
      industryResearchTemplateLabel: (value) => value
    }
  });

  controller.failPending("失败");

  assert.deepEqual(calls, []);
});

test("app ingest shell owns template defaults and labels", () => {
  const { controller, templateInput } = createController();

  controller.syncForms();
  assert.equal(templateInput.value, "industry_overview");
  assert.equal(controller.selectedIndustryResearchTemplate(), "selected:industry_overview");
  assert.equal(controller.industryResearchTemplateLabel("industry_deep_dive"), "label:industry_deep_dive");
});

test("app ingest shell delegates uploader actions", () => {
  const { controller, calls } = createController();

  controller.rememberUploader("lin");
  controller.cancelPending();

  assert.deepEqual(calls, [["rememberUploader", "lin"], ["cancelIngestPending"]]);
});
