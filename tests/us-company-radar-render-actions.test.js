const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyRadarRenderActions
} = require("../frontend/us-company/radar-render-actions.js");

test("US radar render actions render status and hydrate only when needed", () => {
  const originalView = global.WikiUsCompanyRadarView;
  const calls = [];
  global.WikiUsCompanyRadarView = {
    renderUsCompanyRadarView: (payload) => calls.push(["render", payload.status])
  };
  try {
    const actions = createUsCompanyRadarRenderActions({
      $: () => null,
      apiBase: "http://localhost",
      directoryHydration: { hydrateIfNeeded: () => {} },
      getCurrentView: () => "us-radar",
      hydrateUsCompanyRadarStatus: () => calls.push(["hydrate"]),
      usCompanyRadarViewModel: {
        getRenderState: () => ({
          status: { enabled: true },
          actionResult: null,
          radarFilter: "all",
          radarSearch: ""
        }),
        shouldHydrate: () => true
      }
    });

    actions.renderUsCompanyRadarView();

    assert.deepEqual(calls, [
      ["render", { enabled: true }],
      ["hydrate"]
    ]);
  } finally {
    global.WikiUsCompanyRadarView = originalView;
  }
});

test("US directory render action delegates hydration with the rendered state", () => {
  const originalView = global.WikiUsCompanyRadarView;
  const renderState = { status: {}, directoryStatus: { directoryItems: [{ id: "latest" }] }, directoryFilter: "all" };
  let hydratedState = null;
  let renderedDirectoryStatus = null;
  let renderedShowSettings = null;
  global.WikiUsCompanyRadarView = {
    renderUsCompanyDirectoryView: (payload) => {
      renderedDirectoryStatus = payload.directoryStatus;
      renderedShowSettings = payload.showSettings;
    }
  };
  try {
    const actions = createUsCompanyRadarRenderActions({
      $: () => null,
      apiBase: "",
      directoryHydration: { hydrateIfNeeded: (state) => { hydratedState = state; } },
      getCurrentView: () => "us",
      isCurrentUserAdmin: () => true,
      hydrateUsCompanyRadarStatus: () => {},
      usCompanyRadarViewModel: {
        getRenderState: () => renderState,
        shouldHydrate: () => false
      }
    });

    actions.renderUsCompanyDirectoryView();

    assert.equal(hydratedState, renderState);
    assert.equal(renderedDirectoryStatus, renderState.directoryStatus);
    assert.equal(renderedShowSettings, true);
  } finally {
    global.WikiUsCompanyRadarView = originalView;
  }
});
