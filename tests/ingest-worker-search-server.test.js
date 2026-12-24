"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");

const { createIngestWorkerSearchServer } = require("../ingest/ingest-worker-search-server.js");

test("ingest worker search proxy listens before lazily loading its runtime", async () => {
  let loads = 0;
  let handler = null;
  const fakeServer = new EventEmitter();
  fakeServer.listen = (_port, _host, callback) => callback();
  fakeServer.address = () => ({ port: 1235 });
  fakeServer.close = (callback) => callback();
  const proxy = createIngestWorkerSearchServer({
    port: 0,
    createHttpServer: (nextHandler) => {
      handler = nextHandler;
      return fakeServer;
    },
    loadInternalResearchSearchService: async () => {
      loads += 1;
      return {
        getStatus: () => ({ active: 0, queued: 0 }),
        search: async (payload) => ({ ok: true, subject: payload.subject })
      };
    }
  });
  await proxy.start();

  try {
    const coldHealth = await invoke(handler, { method: "GET", url: "/health" });
    assert.equal(coldHealth.ok, true);
    assert.deepEqual(coldHealth.status, { loaded: false, loading: false });
    assert.equal(loads, 0);

    const search = await invoke(handler, {
      method: "POST",
      url: "/api/internal/research-search",
      body: { subject: "MIRAGE" }
    });
    assert.deepEqual(search, { ok: true, subject: "MIRAGE" });
    assert.equal(loads, 1);

    const warmHealth = await invoke(handler, { method: "GET", url: "/health" });
    assert.deepEqual(warmHealth.status, { loaded: true, loading: false, active: 0, queued: 0 });
  } finally {
    await proxy.close();
  }
});

async function invoke(handler, { method, url, body } = {}) {
  let responseBody = "";
  const req = {
    method,
    url,
    headers: { host: "127.0.0.1" },
    socket: { remoteAddress: "127.0.0.1" },
    async *[Symbol.asyncIterator]() {
      if (body) yield Buffer.from(JSON.stringify(body));
    }
  };
  const res = {
    writeHead() {},
    end(value) { responseBody = String(value || ""); }
  };
  await handler(req, res);
  return JSON.parse(responseBody);
}

test("internal search faults are reported locally and the response omits exception details", async () => {
  let handler;
  const errors = [];
  const server = new EventEmitter();
  server.listen = (_port, _host, done) => done();
  server.address = () => ({ port: 1235 });
  server.close = done => done();
  const proxy = createIngestWorkerSearchServer({
    port: 0,
    createHttpServer: fn => { handler = fn; return server; },
    loadInternalResearchSearchService: async () => { throw new Error("private diagnostic"); },
    reportError: error => errors.push(error)
  });
  await proxy.start();
  try {
    const body = await invoke(handler, { method: "POST", url: "/api/internal/research-search", body: {} });
    assert.deepEqual(body, { ok: false, error: "内部搜索服务暂时不可用" });
    assert.equal(errors[0].message, "private diagnostic");
  } finally { await proxy.close(); }
});
