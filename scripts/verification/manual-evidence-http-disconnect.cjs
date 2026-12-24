"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createFinancingRadarRoutes } = require("../../routes/financing-radar-routes.js");
const { createPermissionService } = require("../../auth/permission-service.js");
const { readBodyJson } = require("../../shared/http-json-body-reader.js");
function validateEvidenceHttpFixture({ rootDir, candidateId }) {
  const root = path.resolve(rootDir || ".");
  if (path.dirname(root) !== path.resolve(os.tmpdir()) || !/^manual-evidence-fetch-[a-zA-Z0-9_-]+$/.test(path.basename(root))
    || !["manual-evidence-late-fetch", "manual-evidence-lost-fetch", "manual-evidence-deleted-fetch"].includes(candidateId)) throw new Error("HTTP verifier requires the disposable manual evidence fixture");
}
async function verifyEvidenceHttpDisconnect({ rootDir, store, candidateId, input, fetchPage }) {
  validateEvidenceHttpFixture({ rootDir, candidateId });
  let client, result, finish, fail, timer;
  let modelRequests = 0;
  const finished = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  async function disconnect(signal) {
    assert.equal(signal.aborted, false);
    const cancelled = new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    client.destroy();
    await cancelled;
    assert.equal(signal.reason.code, "HTTP_REQUEST_DISCONNECTED");
  }
  const routes = createFinancingRadarRoutes({ rootDir, postgresWikiStore: store,
    permissionService: createPermissionService(), readBodyJson,
    getEditableRuntimeConfig: () => ({ financingRadar: {} }), getRuntimeCrawlerConfig: () => ({}),
    getModelConfig: () => { modelRequests++; assert.fail("disconnected request must not open a model call"); },
    crawlerService: { fetchPublicPage: (url, options) => fetchPage(url, options, disconnect) },
    json: () => assert.fail("disconnected response must not be written") });
  const action = routes.financingRadarAdminService.runAction;
  routes.financingRadarAdminService.runAction = async (...args) => { result = await action(...args); return result; };
  const server = http.createServer((req, res) => {
    routes.handle(req, res, new URL(req.url, "http://localhost"), { currentUser: { username: "fixture-admin", role: "admin" } })
      .then(handled => { assert.equal(handled, true); assert.equal(req.listenerCount("aborted"), 0); finish(); })
      .catch(fail);
  });
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    client = http.request({ host: "127.0.0.1", port: server.address().port, method: "POST", path: "/api/financing-radar/action",
      headers: { "content-type": "application/json" } });
    client.on("error", error => { if (error.code !== "ECONNRESET") fail(error); });
    client.on("response", () => fail(new Error("Expected connection to close before response")));
    client.end(JSON.stringify({ action: "submit-evidence-urls", candidateId, ...input }));
    await Promise.race([finished, new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error("HTTP disconnect verification timed out")), 10000); })]);
    assert.equal(modelRequests, 0);
    assert.equal(result.ok, false); assert.equal(result.code, candidateId !== "manual-evidence-late-fetch" ? "RADAR_MANUAL_EVIDENCE_RELEASE_FAILED" : "HTTP_REQUEST_DISCONNECTED");
    return result;
  } finally {
    clearTimeout(timer); client?.destroy(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
module.exports = { verifyEvidenceHttpDisconnect, validateEvidenceHttpFixture };
