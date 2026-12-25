const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../frontend/state-client.js");

test("direct links overlap bootstrap with one protected page request and consume it once", async () => {
  const requests = [];
  const user = {};
  const client = create({
    apiBase: "https://localhost", getSession: () => user, getInitialEntryId: () => "a/b",
    apiClient: { requestJson(path) {
      const pending = Promise.withResolvers();
      requests.push({ path, ...pending });
      return pending.promise;
    } }
  });
  const auth = client.hydrateAuthBootstrap();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].path, "/api/entries/detail?entryId=a%2Fb&view=page");
  requests[0].resolve({ authenticated: true, user });
  await auth;
  const first = client.hydrateEntryDetail("a/b");
  requests[1].resolve({ ok: true });
  assert.deepEqual(await first, { ok: true });
  assert.equal(requests.length, 2);
  const next = client.hydrateEntryDetail("a/b");
  requests[2].resolve({ ok: true });
  await next;
});

test("unauthenticated or obsolete direct links never supply data for a different route or login", async () => {
  const user = {};
  for (const [authenticated, session, entry] of [[false, user, "a"], [true, {}, "a"], [true, user, "b"]]) {
    let reads = 0;
    const client = create({
      apiBase: "http://localhost", getSession: () => session, getInitialEntryId: () => "a",
      apiClient: { requestJson: async path => path.includes("/auth/") ? { authenticated, user } : ++reads }
    });
    await client.hydrateAuthBootstrap();
    assert.equal(await client.hydrateEntryDetail(entry), 2);
  }
});

test("bootstrap limits first-paint loading to reader routes and unfiltered company page one", async () => {
  const home = { currentView: "wiki", directoryLayout: "list", wikiDirectoryType: "公司", directoryPage: 1 };
  for (const [patch, entry, scope] of [
    [{}, "", "directory"], [{}, "a", "reader"], [{ currentView: "us" }, "", "reader"],
    [{ currentView: "review" }, "", "initial"], [{ directoryLayout: "cards" }, "", "initial"],
    [{ directoryPage: 2 }, "", "initial"], [{ directoryLevel1: "AI" }, "", "initial"],
    [{ companyDirectoryStageFilters: new Set(["seed"]) }, "", "initial"]
  ]) {
    const requests = [];
    const client = create({
      apiBase: "http://localhost", getInitialEntryId: () => entry, getInitialRoute: () => ({ ...home, ...patch }),
      apiClient: { requestJson: async path => { requests.push(path); return { state: { drafts: [] } }; } }
    });
    await client.hydrateAuthBootstrap();
    assert.equal(requests[0], "/api/auth/bootstrap?scope=" + scope);
    assert.deepEqual(await client.hydrateWorkspace(), { drafts: [] });
    assert.equal(requests.at(-1), "/api/state/core?scope=workspace");
  }
});
