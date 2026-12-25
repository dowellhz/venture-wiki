const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/us-company/radar-action-controller.js");
const { readUsCompanyRadarConfigForm } = require("../frontend/us-company/radar-config-form.js");

test("US radar config form preserves candidate recovery controls", () => {
  const values = {
    "#usRadarMaxEnrichmentAttemptsInput": "3",
    "#usRadarEnrichmentTimeoutInput": "240",
    "#usRadarMaxPublishAttemptsInput": "2",
    "#usRadarPublishRetryDelayInput": "1800",
    "#usRadarLowConfidenceRetentionInput": "5",
    "#usRadarAutoArchiveInsufficientEvidenceInput": true
  };
  const config = readUsCompanyRadarConfigForm({ readInputValue: (selector) => values[selector] ?? "" });
  assert.equal(config.maxEnrichmentAttempts, "3");
  assert.equal(config.enrichmentTimeoutSeconds, "240");
  assert.equal(config.maxPublishAttempts, "2");
  assert.equal(config.publishRetryDelaySeconds, "1800");
  assert.equal(config.lowConfidenceRetentionDays, "5");
  assert.equal(config.autoArchiveInsufficientEvidenceEnabled, true);
});

test("US radar save captures form values before pending render", async () => {
  const posted = [];
  const requested = [];
  let inputValue = "6";
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      postJson: async (url, payload) => {
        posted.push({ url, payload });
        return { ok: true, config: payload.usCompanyRadar };
      },
      requestJson: async (url) => {
        requested.push(url);
        return { ok: true, config: { intervalHours: "6" }, candidates: [] };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({ status: { config: {} } }),
      shouldHydrate: () => false,
      beginAction: () => {},
      applyActionStatus: () => {},
      applyHydratedStatus: () => {},
      failAction: () => {}
    },
    hydrateAuditEvents: async () => {},
    renderUsCompanyRadar: () => {
      inputValue = "12";
    },
    readInputValue: (selector) => selector === "#usRadarIntervalHoursInput" ? inputValue : "",
    getCurrentView: () => "us-radar"
  });

  await controller.saveUsCompanyRadarConfig();

  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, "/api/us-company/config");
  assert.equal(posted[0].payload.usCompanyRadar.intervalHours, "6");
  assert.equal(Object.hasOwn(posted[0].payload.usCompanyRadar, "searchProvider"), false);
  assert.equal(Object.hasOwn(posted[0].payload.usCompanyRadar, "chromiumSearchBaseUrl"), false);
  assert.deepEqual(requested, ["/api/us-company/radar/status?view=page"]);
});

test("US radar manual company action posts company name", async () => {
  const posted = [];
  const requested = [];
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      postJson: async (url, payload) => {
        posted.push({ url, payload });
        return { ok: true, action: "add-company" };
      },
      requestJson: async (url) => {
        requested.push(url);
        return { ok: true, candidates: [{ nameEn: "Anthropic" }] };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({ status: { config: {} } }),
      shouldHydrate: () => false,
      beginAction: () => {},
      applyActionStatus: () => {},
      applyHydratedStatus: () => {},
      failAction: () => {}
    },
    hydrateAuditEvents: async () => {},
    renderUsCompanyRadar: () => {},
    readInputValue: (selector) => selector === "#usRadarManualCompanyInput" ? "Anthropic" : "",
    getCurrentView: () => "us-radar"
  });

  await controller.addManualUsCompany();

  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, "/api/us-company/radar/action");
  assert.equal(posted[0].payload.action, "add-company");
  assert.equal(posted[0].payload.companyName, "Anthropic");
  assert.deepEqual(requested, ["/api/us-company/radar/status?view=page"]);
});

test("US radar search test posts query and current search config", async () => {
  const calls = [];
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      postJson: async (url, payload) => {
        calls.push(["post", url, payload]);
        return {
          ok: true,
          config: { directBingBaseUrl: payload.config.directBingBaseUrl },
          candidates: [],
          searchTest: { query: payload.query, urlCount: 1, hydratedPages: 1, pages: [] },
          message: "搜索测试完成"
        };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({ status: { config: {} } }),
      shouldHydrate: () => false,
      beginAction: (action) => calls.push(["begin", action]),
      applyActionStatus: (payload) => calls.push(["apply", payload.searchTest.query]),
      failAction: () => {}
    },
    renderUsCompanyRadar: () => calls.push(["render"]),
    readInputValue: (selector) => ({
      "#usRadarSearchTestInput": "Omen AI Series A",
      "#usRadarDirectBingBaseUrlInput": "https://www.bing.com"
    }[selector] || ""),
    getCurrentView: () => "us-radar"
  });

  await controller.testUsCompanyRadarSearch();

  assert.equal(calls[0][0], "begin");
  assert.equal(calls[0][1], "search-test");
  assert.equal(calls[2][0], "post");
  assert.equal(calls[2][1], "/api/us-company/radar/search-test");
  assert.equal(calls[2][2].query, "Omen AI Series A");
  assert.equal(calls[2][2].config.directBingBaseUrl, "https://www.bing.com");
  assert.deepEqual(calls.at(-1), ["render"]);
});

test("US radar generic action refreshes status after post", async () => {
  const calls = [];
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      postJson: async (url, payload) => {
        calls.push(["post", url, payload.action]);
        return { ok: true, action: payload.action };
      },
      requestJson: async (url) => {
        calls.push(["get", url]);
        return { ok: true, config: { enabled: "1" }, candidates: [] };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({ status: { config: {} } }),
      shouldHydrate: () => false,
      beginAction: (action) => calls.push(["begin", action]),
      applyActionStatus: () => calls.push(["action-status"]),
      applyHydratedStatus: (payload) => calls.push(["hydrated", payload.config.enabled]),
      failAction: () => {}
    },
    hydrateAuditEvents: async () => {},
    renderUsCompanyRadar: () => calls.push(["render"]),
    getCurrentView: () => "us-radar"
  });

  await controller.runUsCompanyRadarAction("start");

  assert.deepEqual(calls, [
    ["begin", "start"],
    ["render"],
    ["post", "/api/us-company/radar/action", "start"],
    ["action-status"],
    ["get", "/api/us-company/radar/status?view=page"],
    ["hydrated", "1"],
    ["render"]
  ]);
});

test("US radar manual evidence action submits textarea URLs", async () => {
  let posted = null;
  const textarea = { value: "https://example.com/a\nhttps://example.com/b" };
  const originalDocument = global.document;
  global.document = {
    querySelector(selector) {
      if (selector === "#usCompanyRadarView") {
        return {
          querySelector: (childSelector) => childSelector === '[data-us-radar-evidence-urls="candidate_1"]'
            ? textarea
            : null
        };
      }
      return null;
    }
  };
  try {
    const controller = create({
      apiBase: "http://localhost",
      apiClient: {
        postJson: async (url, payload) => {
          posted = { url, payload };
          return { ok: true };
        },
        requestJson: async () => ({ ok: true, candidates: [] })
      },
      usCompanyRadarViewModel: {
        beginAction: () => {},
        applyActionStatus: () => {},
        applyHydratedStatus: () => {},
        failAction: () => {}
      },
      hydrateAuditEvents: async () => {},
      renderUsCompanyRadar: () => {},
      getCurrentView: () => "us-radar"
    });

    await controller.runUsCompanyRadarAction("submit-evidence-urls", "candidate_1");
  } finally {
    global.document = originalDocument;
  }

  assert.deepEqual(posted, {
    url: "/api/us-company/radar/action",
    payload: {
      actor: "US radar 管理页",
      action: "submit-evidence-urls",
      candidateId: "candidate_1",
      urlText: "https://example.com/a\nhttps://example.com/b"
    }
  });
});
