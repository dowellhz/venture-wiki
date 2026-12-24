"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { bindHttpRequestCancellation } = require("../shared/http-request-cancellation.js");
test("normal request body close is not a disconnect; premature response close cancels", () => {
  const req = new EventEmitter(), res = new EventEmitter();
  const binding = bindHttpRequestCancellation(req, res);
  req.emit("close"); assert.equal(binding.signal.aborted, false);
  res.emit("close"); assert.equal(binding.signal.reason.code, "HTTP_REQUEST_DISCONNECTED");
  binding.dispose(); assert.equal(req.listenerCount("aborted"), 0); assert.equal(res.listenerCount("close"), 0);
});
test("completed responses do not cancel work and existing parent reasons are preserved", () => {
  const req = new EventEmitter(), res = new EventEmitter(), parent = new AbortController();
  const binding = bindHttpRequestCancellation(req, res, parent.signal);
  res.writableEnded = true; res.emit("close"); assert.equal(binding.signal.aborted, false);
  const reason = new Error("shutdown"); parent.abort(reason); assert.equal(binding.signal.reason, reason); binding.dispose();
});
test("already disconnected requests cancel immediately and dispose preserves unrelated listeners", () => {
  const req = new EventEmitter(), res = new EventEmitter(); req.aborted = true;
  const observer = () => {}; res.on("close", observer);
  const binding = bindHttpRequestCancellation(req, res); assert.equal(binding.signal.aborted, true);
  binding.dispose(); assert.deepEqual(res.listeners("close"), [observer]);
});
test("radar action supplies disconnect signal and does not write to a closed response", async () => {
  const { createFinancingRadarRoutes } = require("../routes/financing-radar-routes.js");
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const routes = createFinancingRadarRoutes({ permissionService: { hasPermission: () => true }, readBodyJson: async () => ({ action: "submit-evidence-urls" }),
    json: () => assert.fail("closed response") });
  routes.financingRadarAdminService.runAction = async (_payload, context) => {
    entered(); await new Promise(resolve => context.signal.addEventListener("abort", resolve, { once: true }));
    assert.equal(context.signal.reason.code, "HTTP_REQUEST_DISCONNECTED"); return { ok: false };
  };
  const req = Object.assign(new EventEmitter(), { method: "POST" }), res = new EventEmitter();
  const pending = routes.handle(req, res, new URL("http://localhost/api/financing-radar/action"), { currentUser: { username: "admin", role: "admin" } });
  await started; res.destroyed = true; res.emit("close");
  assert.equal(await pending, true); assert.equal(res.listenerCount("close"), 0); assert.equal(req.listenerCount("aborted"), 0);
});
