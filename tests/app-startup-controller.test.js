const assert = require("node:assert/strict");
const test = require("node:test");

const { create } = require("../frontend/app-startup-controller.js");

function createDocumentMock(calls) {
  return {
    body: {
      classList: {
        remove: (name) => calls.push(["removeClass", name])
      }
    }
  };
}

test("app startup controller starts local mode and hydrates background state", async () => {
  const calls = [];
  const listeners = {};
  const appVersion = { textContent: "" };
  const authOverlay = { remove: () => calls.push(["removeAuthOverlay"]) };
  let currentView = "wiki";
  const controller = create({
    windowRef: {
      addEventListener: (eventName, handler) => {
        listeners[eventName] = handler;
        calls.push(["listen", eventName]);
      }
    },
    documentRef: createDocumentMock(calls),
    apiBase: "",
    handlePopState: () => calls.push(["popstate"]),
    hydrateUploaderInput: () => calls.push(["hydrateUploaderInput"]),
    syncIngestForms: () => calls.push(["syncIngestForms"]),
    applyRouteFromUrl: (options) => {
      calls.push(["applyRouteFromUrl", options]);
      currentView = "review";
    },
    switchView: (view, options) => calls.push(["switchView", view, options]),
    getCurrentView: () => currentView,
    render: () => calls.push(["render"]),
    hydrateServerState: async () => calls.push(["hydrateServerState"]),
    hydrateLastBatchIngestStatus: async () => calls.push(["hydrateLastBatchIngestStatus"]),
    query: (selector) => selector === "#appVersion" ? appVersion : selector === "#authOverlay" ? authOverlay : null
  });

  const result = controller.start();
  listeners.popstate();
  await result.serverHydration;

  assert.equal(appVersion.textContent, "v0.8-js local");
  assert.deepEqual(calls, [
    ["listen", "popstate"],
    ["hydrateUploaderInput"],
    ["syncIngestForms"],
    ["applyRouteFromUrl", { replace: true }],
    ["switchView", "review", { replace: true }],
    ["removeClass", "auth-locked"],
    ["removeAuthOverlay"],
    ["render"],
    ["hydrateServerState"],
    ["popstate"],
    ["hydrateLastBatchIngestStatus"]
  ]);
});

test("app startup controller starts authenticated http mode", () => {
  const calls = [];
  const appVersion = { textContent: "" };
  const controller = create({
    windowRef: { addEventListener: (eventName) => calls.push(["listen", eventName]) },
    documentRef: createDocumentMock(calls),
    apiBase: "http://127.0.0.1:1234",
    hydrateUploaderInput: () => calls.push(["hydrateUploaderInput"]),
    syncIngestForms: () => calls.push(["syncIngestForms"]),
    applyRouteFromUrl: (options) => calls.push(["applyRouteFromUrl", options]),
    switchView: (view, options) => calls.push(["switchView", view, options]),
    getCurrentView: () => "admin",
    renderAuthScreen: () => calls.push(["renderAuthScreen"]),
    hydrateAuthState: () => {
      calls.push(["hydrateAuthState"]);
      return Promise.resolve();
    },
    render: () => calls.push(["render"]),
    query: (selector) => selector === "#appVersion" ? appVersion : null
  });

  const result = controller.start();

  assert.equal(appVersion.textContent, "v0.8-js http");
  assert.equal(result.serverHydration, null);
  assert.deepEqual(calls, [
    ["listen", "popstate"],
    ["hydrateUploaderInput"],
    ["syncIngestForms"],
    ["applyRouteFromUrl", { replace: true }],
    ["switchView", "admin", { replace: true }],
    ["renderAuthScreen"],
    ["hydrateAuthState"]
  ]);
});
