"use strict";

const { Result } = require("../shared/result.js");

function createRuntimeConfigCommandService({
  updateRuntimeConfig,
  runtimeConfigQueryService,
  modelConnectionService = null,
  chromiumSearchAdminClient = null,
  openDeepResearchClient = null,
  feishuLongConnectionService = null,
  audit = { record: async () => {} }
} = {}) {
  async function updateConfig({ payload = {}, actor = "" } = {}) {
    assertFunction(updateRuntimeConfig, "runtime config updater");
    assertFunction(runtimeConfigQueryService?.readRuntimeConfig, "runtime config query service");
    const result = await updateRuntimeConfig(payload);
    const chromiumSearchRefresh = await refreshChromiumSearch(payload);
    const feishuLongConnectionRefresh = await refreshFeishuLongConnection(payload, actor);
    await audit.record("runtime.config.update", {
      actor: payload.actor || actor || "前端配置",
      updatedKeys: result.updatedKeys || [],
      feishuLongConnectionRefresh,
      chromiumSearchRefresh
    });
    return {
      ok: true,
      ...result,
      feishuLongConnectionRefresh,
      chromiumSearchRefresh,
      config: await runtimeConfigQueryService.readRuntimeConfig()
    };
  }

  async function testModel({ role } = {}) {
    assertFunction(modelConnectionService?.testModelConnection, "model connection tester");
    return modelConnectionService.testModelConnection(role);
  }

  async function testWebSearch() {
    if (!modelConnectionService?.testWebSearchConnection) {
      return Result.fail("WebSearch 测试服务未启用");
    }
    return modelConnectionService.testWebSearchConnection();
  }

  async function testChromiumSearch({ query } = {}) {
    if (!chromiumSearchAdminClient?.testSearch) return Result.fail("Chromium Search 测试服务未启用");
    return chromiumSearchAdminClient.testSearch(query);
  }

  async function readChromiumSearchStatus() {
    if (!chromiumSearchAdminClient?.getStats) return Result.fail("Chromium Search 状态服务未启用");
    return chromiumSearchAdminClient.getStats();
  }

  async function probeChromiumSearch({ engine, query, actor = "" } = {}) {
    if (!chromiumSearchAdminClient?.probeEngine) return Result.fail("Chromium Search 探测服务未启用");
    const result = await chromiumSearchAdminClient.probeEngine(engine, query);
    await audit.record("chromium_search.engine.probe", {
      actor: actor || "前端配置",
      engine: engine || "",
      ok: result.ok,
      error: result.error || ""
    });
    return result;
  }

  async function testOpenDeepResearch() {
    if (!openDeepResearchClient?.testConnection) {
      return Result.fail("Open Deep Research 测试服务未启用");
    }
    return openDeepResearchClient.testConnection();
  }

  async function refreshChromiumSearch(payload) {
    if (!Object.prototype.hasOwnProperty.call(payload || {}, "chromiumSearch")) return null;
    if (!chromiumSearchAdminClient?.refreshSettings) {
      return Result.fail("Chromium Search 配置同步服务未启用");
    }
    return chromiumSearchAdminClient.refreshSettings();
  }

  async function refreshFeishuLongConnection(payload, actor) {
    if (!Object.prototype.hasOwnProperty.call(payload || {}, "feishu")) return null;
    if (!feishuLongConnectionService?.start) {
      return { ok: false, skipped: true, error: "飞书长连接服务未启用" };
    }
    try {
      const status = await feishuLongConnectionService.start();
      await audit.record("connector.feishu.long_connection.refresh", {
        actor: payload.actor || actor || "前端配置",
        state: status?.state || "",
        status: status?.status || "",
        detail: status?.detail || ""
      });
      return { ok: true, status };
    } catch (error) {
      const message = error?.message || String(error);
      await audit.record("connector.feishu.long_connection.refresh_failed", {
        actor: payload.actor || actor || "前端配置",
        error: message
      });
      return Result.fail(message);
    }
  }

  return Object.freeze({
    updateConfig,
    testModel,
    testWebSearch,
    testChromiumSearch,
    readChromiumSearchStatus,
    probeChromiumSearch,
    testOpenDeepResearch
  });
}

function assertFunction(value, label) {
  if (typeof value !== "function") throw new Error(`Control Plane ${label} unavailable`);
}

module.exports = { createRuntimeConfigCommandService };
