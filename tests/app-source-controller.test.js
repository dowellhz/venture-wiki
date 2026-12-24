const test = require("node:test");
const assert = require("node:assert/strict");

const sourceControllerApi = require("../frontend/app-source-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const sources = [{ id: "src_1", title: "来源" }];
  const controller = sourceControllerApi.create({
    query: () => null,
    getSources: () => sources,
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    excerpt: (value) => String(value || ""),
    formatAuditTime: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || ""),
    apiClient: {
      request: async () => ({
        text: async () => "archive body",
        headers: { get: () => "text/plain" }
      })
    },
    sourcesView: {
      renderSourcesView: (input) => calls.push(["renderSourcesView", input]),
      renderSourceArchiveDialogLoading: (input) => calls.push(["loading", input]),
      renderSourceArchiveDialogContent: (input) => calls.push(["content", input]),
      renderSourceArchiveDialogError: (input) => calls.push(["error", input])
    },
    ...overrides
  });
  return { controller, calls, sources };
}

test("app source controller renders sources with current state", () => {
  const { controller, calls, sources } = createController();

  controller.renderSources();

  assert.equal(calls[0][0], "renderSourcesView");
  assert.equal(calls[0][1].sources, sources);
});

test("app source controller opens source archive content", async () => {
  const { controller, calls } = createController();

  await controller.openSourceArchive("src_1", "summary.txt", "摘要");

  assert.equal(calls[0][0], "loading");
  assert.equal(calls[0][1].source.id, "src_1");
  assert.equal(calls[1][0], "content");
  assert.equal(calls[1][1].text, "archive body");
  assert.equal(calls[1][1].contentType, "text/plain");
});

test("app source controller renders archive errors", async () => {
  const expectedError = new Error("network");
  const { controller, calls } = createController({
    apiClient: {
      request: async () => {
        throw expectedError;
      }
    }
  });

  await controller.openSourceArchive("src_1", "summary.txt", "摘要");

  assert.equal(calls[1][0], "error");
  assert.equal(calls[1][1].error, expectedError);
});
