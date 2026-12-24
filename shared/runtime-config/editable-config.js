const { getCrawlerConfig } = require("./crawler-config.js");
const { getChromiumSearchConfig } = require("./chromium-search-config.js");
const { getFeishuConfig } = require("./feishu-config.js");
const { getModelConfig } = require("./model-config.js");
const { getWebSearchConfig } = require("./web-search-config.js");
const {
  getBackgroundTasksConfig,
  getEditableCompanyProfileV2Config,
  getFinancingRadarConfig,
  getFinancingReportWorkerConfig,
  getOpenDeepResearchConfig
} = require("./task-config.js");

function getEditableRuntimeConfig(crawlerConfig = null) {
  return {
    model: getModelConfig(crawlerConfig),
    crawler: crawlerConfig || getCrawlerConfig(),
    chromiumSearch: getChromiumSearchConfig(),
    webSearch: getWebSearchConfig(),
    openDeepResearch: getOpenDeepResearchConfig(),
    feishu: getFeishuConfig(),
    backgroundTasks: getBackgroundTasksConfig(),
    companyProfileV2: getEditableCompanyProfileV2Config(),
    financingReports: getFinancingReportWorkerConfig(),
    financingRadar: getFinancingRadarConfig()
  };
}

module.exports = {
  getEditableRuntimeConfig
};
