const { createAuditRecorder } = require("../shared/service-decorators.js");
const { normalizeFeishuEvent } = require("./feishu/event-utils.js");
const { getConfiguredFeishuConnectionsForBroadcast, getFeishuConfig: normalizeFeishuConfig } = require("./feishu/config.js");
const {
  conversationKey,
  conversationPrivateKey,
  conversationSharedKey
} = require("./feishu/conversation-store.js");
const {
  buildCompanyIntroReply,
  formatQaReply
} = require("./feishu/reply-formatters.js");
const {
  extractCompanyName,
  extractCompanyQueryCommand,
  extractLocalCompanyLookupText,
  extractPlainCompanyQuery,
  isConnectionTestText,
  isCreationConfirmation,
  isGenericCompanyFieldText,
  isPlainQuestionForActiveCompany,
  isPlainUnsupportedChatText,
  isQuestionLikeText,
  looksLikeCompanyFieldQuestion,
  shouldTreatPendingMaterialReplyAsQuestion,
} = require("./feishu/text-utils.js");
const {
  companyAliasCandidates,
  findCompanyEntry,
  findCompanyMentionRecord,
  findCompanyRecord,
  normalizeCompanyLookupName
} = require("./feishu/company-records.js");
const { createFeishuConnectorServices } = require("./feishu/connector-services.js");
const { createFeishuConnectorStateReader } = require("../storage/local/feishu-connector-state-reader.js");

function createFeishuConnector({
  getRawFeishuConnections = () => [],
  ingestService,
  startBackgroundJob,
  appendAuditEvent,
  readState = null,
  connectorStateReader = null,
  wikiRepositoryV2 = null,
  qaService = null,
  entryWorkflowService = null,
  entryPdfService = null,
  crawlerService = null,
  documentExtractionService = null,
  intentRouterService = null,
  meetingPrepPdfService = null,
  meetingPrepService = null,
  meetingSumRuntime = null,
  researchRequestParser = null,
  now,
  cwd = process.cwd(),
  fetchImpl = globalThis.fetch,
  getFeishuConfig = null,
  getFeishuConnectionsForBroadcast = null
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const stateReader = connectorStateReader
    || (readState ? createFeishuConnectorStateReader({ readState, appendAuditEvent }) : null);
  const readConnectorState = stateReader?.readConnectorState
    ? (scope, detail = {}) => stateReader.readConnectorState(scope, detail)
    : null;
  const {
    buildIngestPayloadFromEvent,
    messageReceiver,
    messageSender,
    resumeMeetingPrepJob,
    resumeMeetingSumJob
  } = createFeishuConnectorServices({
    appendAuditEvent,
    audit,
    crawlerService,
    cwd,
    documentExtractionService,
    entryPdfService,
    entryWorkflowService,
    fetchImpl,
    getBroadcastConnections,
    getConfig,
    getStatus,
    ingestService,
    intentRouterService,
    meetingPrepPdfService,
    meetingPrepService,
    meetingSumRuntime,
    researchRequestParser,
    now,
    qaService,
    readConnectorState,
    startBackgroundJob,
    wikiRepositoryV2
  });

  function getStatus() {
    const config = getConfig();
    const missing = [];
    if (!config.verificationToken) missing.push("FEISHU_VERIFICATION_TOKEN");
    if (!config.appId) missing.push("FEISHU_APP_ID");
    if (!config.appSecret) missing.push("FEISHU_APP_SECRET");
    return {
      name: "飞书",
      status: config.enabled ? "已启用" : "未配置",
      detail: config.enabled
        ? `事件回调：/api/connectors/feishu/webhook；${config.canDownloadFiles ? "支持附件下载" : "仅支持文本和链接，附件下载需配置 App 凭证"}`
        : `配置 ${missing.join(" / ") || "FEISHU_ENABLED=1"} 后启用事件入库`,
      webhookPath: "/api/connectors/feishu/webhook",
      enabled: config.enabled,
      canDownloadFiles: config.canDownloadFiles,
      deliveryReadiness: messageSender.getDeliveryReadiness(),
      verificationTokenConfigured: Boolean(config.verificationToken)
    };
  }

  async function handleWebhook(payload = {}, headers = {}) {
    return messageReceiver.handleWebhook(payload, headers);
  }

  async function handleLongConnectionEvent(data = {}, options = {}) {
    return messageReceiver.handleLongConnectionEvent(data, options);
  }

  async function testConnection(options = {}) {
    return messageSender.testConnection(options);
  }

  async function broadcastText(options = {}) {
    return messageSender.broadcastText(options);
  }

  async function broadcastFile(options = {}) {
    return messageSender.broadcastFile(options);
  }

  async function switchBroadcastContext(options = {}) {
    return messageSender.switchBroadcastContext(options);
  }

  function getConfig(options = {}) {
    return getFeishuConfig ? getFeishuConfig(options) : normalizeFeishuConfig({ ...options, connections: getRawFeishuConnections() });
  }

  function getBroadcastConnections() {
    return getFeishuConnectionsForBroadcast ? getFeishuConnectionsForBroadcast() : getConfiguredFeishuConnectionsForBroadcast(getRawFeishuConnections());
  }

  return {
    getStatus,
    testConnection,
    broadcastText,
    broadcastFile,
    switchBroadcastContext,
    handleWebhook,
    handleLongConnectionEvent,
    buildIngestPayloadFromEvent,
    resumeMeetingPrepJob,
    resumeMeetingSumJob
  };
}

module.exports = {
  createFeishuConnector,
  extractCompanyName,
  normalizeFeishuEvent,
  isConnectionTestText,
  extractPlainCompanyQuery,
  extractLocalCompanyLookupText,
  extractCompanyQueryCommand,
  isPlainQuestionForActiveCompany,
  isPlainUnsupportedChatText,
  conversationKey,
  conversationPrivateKey,
  conversationSharedKey,
  findCompanyEntry,
  findCompanyRecord,
  findCompanyMentionRecord,
  buildCompanyIntroReply,
  formatQaReply,
  normalizeCompanyLookupName,
  companyAliasCandidates,
  isCreationConfirmation,
  isQuestionLikeText,
  looksLikeCompanyFieldQuestion,
  isGenericCompanyFieldText,
  shouldTreatPendingMaterialReplyAsQuestion
};
