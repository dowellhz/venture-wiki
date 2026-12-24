const { Result } = require("../shared/result.js");
const { normalizeCompanyName } = require("./candidate-utils.js");
const { shouldProcessExistingCandidatesAfterConfigChange } = require("./candidate-workflow-service.js");
const { normalizeConfig } = require("./radar-config-service.js");
const { buildUsCompanyEnrichmentQueries } = require("./search-query-builder.js");
const {
  createUsCompanyAdminScanRunService,
  reconcileCandidatesAfterEnrichment,
  summarizeSourceResults
} = require("./admin-scan-run-service.js");

function createUsCompanyAdminScanConfigService({
  readRadarState,
  writeRadarState,
  getStatus,
  audit,
  searchPort,
  discoveryService,
  enrichCandidateList,
  enrichPendingCandidates,
  applyAutomation,
  enqueueCandidateProcessing = null,
  acquireScanLease = null,
  readDiscoveryEventMetrics = null,
  readDiscoverySourceHealth = null
}) {
  const scanRunService = createUsCompanyAdminScanRunService({
    readRadarState,
    writeRadarState,
    getStatus,
    audit,
    discoveryService,
    enrichCandidateList,
    applyAutomation,
    enqueueCandidateProcessing,
    acquireScanLease,
    readDiscoveryEventMetrics,
    readDiscoverySourceHealth
  });
  async function saveConfig(payload = {}) {
    const config = normalizeConfig(payload.usCompanyRadar || payload);
    const radar = await readRadarState({ metadataOnly: true });
    const now = new Date().toISOString();
    const next = { ...radar, config, configUpdatedAt: now, updatedAt: now };
    await writeRadarState(next);
    await audit.record("us_company.radar.config.update", {
      actor: payload.actor || "US radar",
      config
    });
    if (shouldProcessExistingCandidatesAfterConfigChange(config)) {
      await processExistingCandidatesAfterConfigChange({ ...payload, config });
    }
    return { ...(await getStatus()), message: "已保存 US radar 配置" };
  }

  async function testSearch(payload = {}) {
    const query = String(payload.query || payload.q || "").trim();
    const companyName = normalizeCompanyName(payload.companyName || payload.name || query);
    if (!query && !companyName) return Result.fail("请输入搜索关键词");
    if (!searchPort?.search) return Result.fail("US 搜索服务不可用");
    const subject = companyName || query;
    const queries = query
      ? [{ key: "manual_test", section: "funding_event", query }]
      : buildUsCompanyEnrichmentQueries({ companyName, nameEn: companyName }).slice(0, 3);
    const result = await searchPort.search(subject, queries, {
      queryLimit: Math.max(1, Math.min(3, Number(payload.queryLimit || 1))),
      maxCandidatePages: Math.max(1, Math.min(12, Number(payload.maxCandidatePages || 8))),
      maxHydratedPages: Math.max(1, Math.min(12, Number(payload.maxHydratedPages || 8))),
      targetUsablePages: Math.max(1, Math.min(12, Number(payload.targetUsablePages || 4)))
    });
    const pages = (result.pages || []).map((page) => ({
      url: page.url || "",
      title: page.title || page.url || "",
      provider: page.provider || "",
      intent: page.intent || "",
      query: page.query || "",
      rawTextLength: String(page.rawText || "").trim().length,
      hasText: Boolean(String(page.rawText || "").trim()),
      searchSummary: page.searchSummary || page.searchSnippet || ""
    })).filter((page) => page.url);
    const searchTest = {
      ok: true,
      query: queries[0]?.query || query || companyName,
      subject,
      providers: result.providers || [],
      urlCount: (result.urls || []).length,
      pageCount: pages.length,
      hydratedPages: pages.filter((page) => page.hasText).length,
      pages: pages.slice(0, 12)
    };
    await audit.record("us_company.radar.search_test", {
      actor: payload.actor || "US radar",
      query: searchTest.query,
      subject,
      urls: searchTest.urlCount,
      hydratedPages: searchTest.hydratedPages,
      providers: searchTest.providers
    });
    return {
      ...(await getStatus()),
      action: "search-test",
      searchTest,
      message: `搜索测试完成：找到 ${searchTest.urlCount} 个 URL，可读正文 ${searchTest.hydratedPages} 个。`
    };
  }

  async function setEnabled(payload, enabled) {
    const radar = await readRadarState({ metadataOnly: true });
    const config = normalizeConfig({ ...radar.config, enabled });
    const now = new Date().toISOString();
    await writeRadarState({ ...radar, config, configUpdatedAt: now, updatedAt: now });
    await audit.record(enabled === "1" ? "us_company.radar.start" : "us_company.radar.stop", {
      actor: payload.actor || "US radar"
    });
    if (enabled === "1" && shouldProcessExistingCandidatesAfterConfigChange(config)) {
      await processExistingCandidatesAfterConfigChange({ ...payload, config });
    }
    return { ...(await getStatus()), action: enabled === "1" ? "start" : "stop", message: enabled === "1" ? "已启用 US radar 配置。" : "已停止 US radar 配置。" };
  }

  async function processExistingCandidatesAfterConfigChange(payload = {}) {
    if (enqueueCandidateProcessing && !payload.executeQueued) return enqueueCandidateProcessing(payload);
    const snapshot = await readRadarState({ candidatesOnly: true });
    const currentRadar = payload.executeQueued && payload.coordinationLease
      ? { ...snapshot, coordinationLease: payload.coordinationLease } : snapshot;
    const config = normalizeConfig(payload.config || currentRadar.config || {});
    if (config.autoEnrichEnabled === "1") {
      return enrichPendingCandidates({
        ...payload,
        actor: payload.actor || "US radar",
        limit: config.maxEnrichments || 3,
        reason: "config-updated"
      }, currentRadar);
    }
    if (config.autoPublishEnabled === "1" || config.autoLinkEnabled === "1") {
      const radar = currentRadar;
      const automation = await applyAutomation(Array.isArray(radar.candidates) ? radar.candidates : [], config, payload.actor || "US radar", payload);
      if (automation.changed || automation.linked || automation.published || automation.archived) {
        await writeRadarState({ ...radar, candidates: automation.candidates, updatedAt: new Date().toISOString() });
      }
      const archived = automation.archived || 0;
      return {
        ...(payload.executeQueued ? { candidateCount: radar.candidates.length } : await getStatus()),
        action: "process-existing",
        message: `已处理现有候选：自动链接 ${automation.linked} 条，自动入库 ${automation.published} 条，自动忽略 ${archived} 条。`
      };
    }
    return { ...(payload.executeQueued ? { candidateCount: currentRadar.candidates.length } : await getStatus()), action: "process-existing", message: "没有需要自动处理的现有候选。" };
  }

  return {
    processExistingCandidatesAfterConfigChange,
    processPendingDiscoveryEvents: scanRunService.processPendingDiscoveryEvents,
    runManualScan: scanRunService.runManualScan,
    saveConfig,
    setEnabled,
    testSearch
  };
}

module.exports = {
  createUsCompanyAdminScanConfigService,
  reconcileCandidatesAfterEnrichment,
  summarizeSourceResults
};
