const assert = require("node:assert/strict");
const test = require("node:test");
require("../frontend/batch-ingest-view.js");
const { create } = require("../frontend/batch-ingest-controller.js");
const { createTestDom, installDomGlobals } = require("./helpers/dom.js");

function createHarness(statusPayload) {
  const dom = createTestDom(`
    <form id="batchIngestForm">
      <input id="uploaderInput" value="研究员 A" />
      <input id="channelInput" value="网页上传" />
      <textarea id="batchCompanyNamesInput"></textarea>
      <button id="batchIngestSubmitBtn"></button>
      <span id="batchIngestMessage"></span>
      <div id="batchIngestResults" hidden></div>
    </form>
  `);
  const { document } = dom.window;
  const restore = installDomGlobals(dom, ["localStorage"]);
  const controller = create({
    $: (selector) => document.querySelector(selector),
    apiBase: "http://127.0.0.1:1234",
    apiClient: {
      postJson: async () => ({ ok: true, batchId: "batch_1", count: 2 }),
      requestJson: async () => statusPayload
    },
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;"),
    rememberUploader: () => {},
    hydrateServerState: async () => {},
    switchView: () => {},
    renderApp: () => {}
  });
  return {
    controller,
    document,
    restore
  };
}

test("batch ingest hides result rows when every company succeeds", async () => {
  const harness = createHarness({
    ok: true,
    metrics: { succeeded: 2, failed: 0, pending: 0, running: 0 },
    queue: {},
    items: [
      { id: "1", companyName: "章鱼动力", status: "succeeded", result: { entryTitle: "章鱼动力", entryId: "entry_1" } },
      { id: "2", companyName: "分子之心", status: "succeeded", result: { entryTitle: "分子之心", entryId: "entry_2" } }
    ]
  });
  try {
    harness.document.querySelector("#batchCompanyNamesInput").value = "章鱼动力\n分子之心";
    await harness.controller.processBatchIngestion({ preventDefault() {} });
    const results = harness.document.querySelector("#batchIngestResults");
    assert.equal(results.hidden, true);
    assert.equal(results.innerHTML, "");
    assert.match(harness.document.querySelector("#batchIngestMessage").textContent, /成功 2 个/);
  } finally {
    harness.restore();
  }
});

test("batch ingest still renders failed rows after mixed completion", async () => {
  const harness = createHarness({
    ok: true,
    metrics: { succeeded: 1, failed: 1, pending: 0, running: 0 },
    queue: {},
    items: [
      { id: "1", companyName: "章鱼动力", status: "succeeded", result: { entryTitle: "章鱼动力", entryId: "entry_1" } },
      { id: "2", companyName: "失败公司", status: "discarded", error: "资料不足" }
    ]
  });
  try {
    harness.document.querySelector("#batchCompanyNamesInput").value = "章鱼动力\n失败公司";
    await harness.controller.processBatchIngestion({ preventDefault() {} });
    const results = harness.document.querySelector("#batchIngestResults");
    assert.equal(results.hidden, false);
    assert.match(results.innerHTML, /失败公司/);
    assert.doesNotMatch(results.innerHTML, /章鱼动力/);
  } finally {
    harness.restore();
  }
});
