const assert = require("node:assert/strict");
const test = require("node:test");
require("../frontend/ingest-support-view.js");
const { create } = require("../frontend/ingest-support-controller.js");

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); }
  };
}

test("ingest support controller stores and hydrates uploader cache", () => {
  const storage = createStorage();
  const elements = {
    "#uploaderSuggestions": { innerHTML: "" },
    "#uploaderInput": { value: "" }
  };
  const controller = create({
    $: (selector) => elements[selector] || null,
    localStorage: storage,
    escapeHtml: (value) => String(value)
  });

  controller.rememberUploader("研究员 A");
  controller.rememberUploader("研究员 B");
  controller.hydrateUploaderInput();

  assert.deepEqual(controller.loadUploaderCache(), ["研究员 B", "研究员 A"]);
  assert.equal(elements["#uploaderInput"].value, "研究员 B");
  assert.match(elements["#uploaderSuggestions"].innerHTML, /研究员 B/);
});

test("ingest support controller sanitizes html failures", () => {
  const controller = create();

  assert.equal(
    controller.sanitizeFailureMessage("<html><head><title>502 Bad Gateway</title></head><body></body></html>"),
    "行业 Deep Research 失败：远端服务返回 502 Bad Gateway，已过滤错误页，请稍后重新提交。"
  );
  assert.equal(controller.stripHtml("<p>A&nbsp;&amp;&nbsp;B</p>"), "A & B");
});

test("ingest support controller cancels backend job", () => {
  let rendered = false;
  let posted = null;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      postJson(route, body) {
        posted = { route, body };
        return Promise.resolve({ ok: true });
      }
    },
    ingestViewModel: {
      cancelPending: () => ({ jobId: "job_1", uploader: "研究员" })
    },
    render: () => { rendered = true; }
  });

  controller.cancelIngestPending();

  assert.equal(rendered, true);
  assert.deepEqual(posted, { route: "/api/jobs/cancel", body: { jobId: "job_1", actor: "研究员" } });
});
