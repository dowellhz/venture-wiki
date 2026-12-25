const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/wiki-directory-client.js");

test("wiki directory client fetches encoded directory pages with a timeout signal", async () => {
  let requestedRoute = "";
  let requestedOptions = null;
  const client = create({
    apiBase: "http://localhost:1234",
    apiClient: {
      requestJson: async (route, options = {}) => {
        requestedRoute = route;
        requestedOptions = options;
        return { ok: true, page: { entries: [{ id: "company_1" }] } };
      }
    }
  });

  const page = await client.fetchEntries({
    type: "公司",
    page: 2,
    pageSize: 10,
    level1: "AI 应用",
    stageFilters: ["A轮", "B轮"],
    categoryFilters: ["AI 与智能化"],
    timeoutMs: 1000
  });

  assert.deepEqual(page, { entries: [{ id: "company_1" }] });
  assert.match(requestedRoute, /^\/api\/wiki-directory\/entries\?/);
  assert.match(requestedRoute, /type=%E5%85%AC%E5%8F%B8/);
  assert.match(requestedRoute, /level1=AI\+%E5%BA%94%E7%94%A8/);
  assert.match(requestedRoute, /stage=A%E8%BD%AE/);
  assert.match(requestedRoute, /stage=B%E8%BD%AE/);
  assert.match(requestedRoute, /category=AI\+%E4%B8%8E%E6%99%BA%E8%83%BD%E5%8C%96/);
  assert.ok(requestedOptions.signal);
});

test("wiki directory client gives remote directory pages a longer default timeout", async () => {
  let signal = null;
  const client = create({
    apiBase: "http://localhost:1234",
    apiClient: {
      requestJson: async (_route, options = {}) => {
        signal = options.signal;
        return { ok: true, page: { entries: [] } };
      }
    }
  });

  await client.fetchEntries({ type: "公司" });

  assert.ok(signal);
  assert.equal(signal.aborted, false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(signal.aborted, false);
});

test("wiki directory client sends industry content type", async () => {
  let requestedUrl = "";
  const client = create({
    apiBase: "/",
    apiClient: {
      requestJson: async (url) => {
        requestedUrl = url;
        return { ok: true, page: { entries: [] } };
      }
    }
  });

  await client.fetchEntries({
    type: "行业",
    graphNodeType: "technology",
    graphKey: "latent world action model",
    contentType: "paper_analysis",
    page: 1
  });

  assert.match(requestedUrl, /graphNodeType=technology/);
  assert.match(requestedUrl, /graphKey=latent\+world\+action\+model/);
  assert.match(requestedUrl, /contentType=paper_analysis/);
});

test("directory reads coalesce by query and session, discard old results and allow retry", async () => {
  let user = {};
  const reads = [];
  const client = create({
    apiBase: "http://localhost", getSession: () => user,
    apiClient: { requestJson() {
      const read = Promise.withResolvers();
      reads.push(read);
      return read.promise;
    } }
  });
  const fetch = (page = 1) => client.fetchEntries({ type: "人物", page });
  const first = fetch(), duplicate = fetch(), other = fetch(2);
  assert.equal(reads.length, 2);
  user = {};
  const next = fetch();
  reads[0].resolve({ ok: true, page: { id: 1 } });
  reads[1].resolve({ ok: true, page: { id: 2 } });
  assert.deepEqual(await Promise.all([first, duplicate, other]), [null, null, null]);
  const same = fetch();
  assert.equal(reads.length, 3);
  reads[2].reject(new Error("offline"));
  await Promise.all([assert.rejects(next, /offline/), assert.rejects(same, /offline/)]);
  const retry = fetch();
  reads[3].resolve({ ok: true, page: { id: 3 } });
  assert.deepEqual(await retry, { id: 3 });
});
