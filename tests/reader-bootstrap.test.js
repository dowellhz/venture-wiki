"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createApiRouteTestbed } = require("./helpers/api-route.js");
const { createWorkspaceLoader } = require("../frontend/app-shell-support.js");

test("authenticated reading skips workspace queries and completes them once without another company page", async () => {
  let user = null;
  const calls = [];
  const testbed = createApiRouteTestbed({
    authService: { currentUser: async () => user, requireAuth: async () => user },
    readClientStateCore: async () => {
      calls.push("core");
      return { drafts: [{ id: "draft" }], entries: [], financingRadar: { enabled: true } };
    },
    postgresWikiStore: {
      readWikiDirectorySummary: async () => {
        calls.push("counts");
        return { counts: { 公司: 15 }, companyTaxonomy: [] };
      },
      readWikiDirectoryCompanyRootPage: async () => {
        calls.push("root");
        return { entries: [{ id: "a" }] };
      }
    }
  });
  const boot = scope => testbed.handle("/api/auth/bootstrap?scope=" + scope).then(r => r.payload);
  assert.equal((await boot("directory")).authenticated, false);
  user = { username: "user" };
  const reader = await boot("reader");
  assert.equal(reader.state.__workspacePending, true);
  assert.deepEqual(calls, []);
  const home = await boot("directory");
  assert.equal(home.state.directoryPages.companyRoot.entries[0].id, "a");
  assert.deepEqual(calls, ["root"]);
  const { payload } = await testbed.handle("/api/state/core?scope=workspace");
  assert.equal(payload.state.drafts[0].id, "draft");
  assert.equal(payload.state.counts.byType.公司, 15);
  assert.equal(payload.state.financingRadar.enabled, true);
  assert.equal(payload.state.directoryPages, undefined);
  assert.deepEqual(calls, ["root", "core", "counts"]);
});

function fixture(readerBusy = () => false) {
  const status = { hidden: true, button: {}, label: {}, querySelector: name => name === "span" ? status.label : status.button };
  const auth = { authenticated: true, user: {} };
  const scheduled = [], reads = [];
  const model = { view: "wiki", state: { entries: [], drafts: [], __workspacePending: true } };
  const loader = createWorkspaceLoader({
    query: sel => sel === "#workspaceLoadStatus" ? status : null,
    getState: () => model.state, getAuthState: () => auth, getCurrentView: () => model.view,
    readerBusy, schedule: run => scheduled.push(run),
    stateClient: { hydrateWorkspace: signal => {
      const req = Promise.withResolvers();
      reads.push({ signal, ...req });
      return req.promise;
    } },
    onReady: state => { model.state = state; }
  });
  loader.start();
  return { loader, model, auth, status, reads, scheduled };
}

test("workspace completion preserves the current article, sources and edits", async () => {
  const { model, scheduled, reads } = fixture();
  const done = scheduled[0]();
  model.state = { ...model.state, entries: ["article"], sources: ["source"], financingRadar: { newer: true } };
  reads[0].resolve({ drafts: ["draft"], counts: { entries: 5 }, entries: [], sources: [], financingRadar: {} });
  await done;
  assert.deepEqual(model.state, {
    entries: ["article"], sources: ["source"], financingRadar: { newer: true }, drafts: ["draft"], counts: { entries: 5 }
  });
});

test("workspace results cannot cross a logout, login change or newer refresh", async () => {
  for (const change of ["reset", "switch", "refresh"]) {
    const { loader, model, auth, reads, scheduled } = fixture();
    const done = scheduled[0]();
    if (change === "reset") loader.reset();
    if (change === "switch") auth.user = {};
    if (change === "refresh") model.state = { drafts: [] };
    reads[0].resolve({ drafts: ["old"] });
    await done;
    assert.deepEqual(model.state.drafts, []);
    if (change === "reset") assert.equal(reads[0].signal.aborted, true);
  }
});

test("opening review starts the pending read immediately, with visible error and retry", async () => {
  const { loader, model, reads, scheduled, status } = fixture();
  model.view = "review";
  assert.equal(loader.waitForWorkspace(), true);
  await scheduled[0]();
  assert.equal(reads.length, 1);
  reads[0].reject(new Error("offline"));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(status.button.hidden, false);
  model.state.companyTaxonomy = ["edited"];
  const retry = status.button.onclick();
  reads[1].resolve({ drafts: ["active"], companyTaxonomy: ["old"] });
  await retry;
  assert.equal(status.hidden, true);
  assert.deepEqual(model.state.drafts, ["active"]);
  assert.deepEqual(model.state.companyTaxonomy, ["edited"]);
  assert.equal(loader.waitForWorkspace(), false);
});

test("a busy reader gets one grace period and switching to review bypasses it", async () => {
  for (const review of [false, true]) {
    const { loader, model, scheduled, reads } = fixture(() => true);
    await scheduled[0]();
    assert.equal(reads.length, 0);
    if (review) {
      model.view = "review";
      assert.equal(loader.waitForWorkspace(), true);
      assert.equal(reads.length, 1);
    }
    const done = scheduled[1]();
    assert.equal(reads.length, 1);
    reads[0].resolve({ drafts: ["draft"] });
    await done;
    assert.deepEqual(model.state.drafts, ["draft"]);
    assert.equal(scheduled.length, 2);
  }
});

test("later metadata keeps fields updated on the same state object", async () => {
  const { model, scheduled, reads } = fixture();
  const done = scheduled[0]();
  model.state.companyTaxonomy = ["updated"];
  reads[0].resolve({ companyTaxonomy: ["original"], drafts: [] });
  await done;
  assert.deepEqual(model.state.companyTaxonomy, ["updated"]);
});

test("switching to settings waits for the authoritative taxonomy", async () => {
  const { loader, model, reads, status } = fixture();
  model.view = "admin";
  assert.equal(loader.waitForWorkspace(), true);
  assert.equal(status.hidden, false);
  reads[0].resolve({ drafts: [], companyTaxonomy: ["configured"] });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(model.state.companyTaxonomy, ["configured"]);
  assert.equal(loader.waitForWorkspace(), false);
  assert.equal(status.hidden, true);
});
