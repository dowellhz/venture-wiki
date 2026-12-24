const test = require("node:test");
const assert = require("node:assert/strict");

const logServiceApi = require("../frontend/app-client-log-service.js");

test("app client log service sends logs when api is configured", () => {
  const calls = [];
  const service = logServiceApi.create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: { sendClientLog: (event, detail) => calls.push([event, detail]) }
  });

  service.send("app-start", { href: "/wiki" });
  service.warn("加载失败", new Error("offline"));

  assert.equal(calls[0][0], "app-start");
  assert.deepEqual(calls[0][1], { href: "/wiki" });
  assert.equal(calls[1][0], "warn");
  assert.equal(calls[1][1].detail.message, "offline");
  assert.equal(calls[1][1].detail.name, "Error");
});

test("app client log service skips logs without api", () => {
  const calls = [];
  const service = logServiceApi.create({
    apiBase: "",
    apiClient: { sendClientLog: (...args) => calls.push(args) }
  });

  service.send("app-start", {});

  assert.deepEqual(calls, []);
});

test("app client log service serializes circular details", () => {
  const service = logServiceApi.create();
  const detail = {};
  detail.self = detail;

  assert.equal(service.serialize(detail), "[object Object]");
});
