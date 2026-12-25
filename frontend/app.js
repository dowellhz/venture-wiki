const STORAGE_KEY = "enterprise-ai-wiki-state-v1";
const STATE_SCHEMA_VERSION = "editable-company-taxonomy-v1";
const UPLOADER_CACHE_KEY = "enterprise-ai-wiki-uploaders-v1";
const LAST_UPLOADER_KEY = "enterprise-ai-wiki-last-uploader-v1";
const AUTH_SESSION_HINT_KEY = "enterprise-ai-wiki-authenticated-v1";
const API_BASE = location.protocol.startsWith("http") ? location.origin : "http://localhost:1234";
const AUTH_CHECKING_MESSAGE = "正在检查访问状态，请稍候。";
const AUTH_REQUIRED_MESSAGE = "未检测到有效访问会话，请联系管理员确认访问权限。";
const refs = {};
const apiClient = window.WikiApiClient?.create(API_BASE, { onUnauthorized: handleApiUnauthorized });
const ingestClient = window.WikiIngestClient?.create({ apiBase: API_BASE, apiClient });
const getActiveSession = () => refs.authViewModel?.getAuthState?.().user;
const wikiDirectoryClient = window.WikiDirectoryClient?.create({
  apiBase: API_BASE, apiClient, getSession: getActiveSession
});
const clientLogService = window.WikiAppClientLogService.create({ apiBase: API_BASE, apiClient });
const browserLogger = { warn: clientLogService.warn, error: clientLogService.error };
const formatters = {
  excerpt: window.WikiFormatters.excerpt,
  formatIntroParagraphs: window.WikiFormatters.formatIntroParagraphs,
  formatRichText: window.WikiFormatters.formatRichText,
  formatMarkdownDocument: window.WikiFormatters.formatMarkdownDocument,
  formatFinancialDataText: window.WikiFormatters.formatFinancialDataText,
  formatFinancialDataStructure: window.WikiFormatters.formatFinancialDataStructure,
  formatFinancingHistoryText: window.WikiFormatters.formatFinancingHistoryText,
  formatStructuredContentCharts: window.WikiEntryContentChartView.renderSectionCharts,
  formatFinancingGrowthCharts: window.WikiEntryContentChartView.renderFinancingGrowthCharts,
  formatFinancingReportCharts: window.WikiEntryContentChartView.renderFinancingReportCharts,
  formatEditorText: window.WikiFormatters.formatEditorText,
  escapeHtml: window.WikiFormatters.escapeHtml
};
const { formatAuditTime } = window.WikiAdminView;
const dates = {
  nowIso: window.WikiDateUtils.nowIso,
  parseTimestampMs: window.WikiDateUtils.parseTimestampMs,
  normalizeTimestamp: window.WikiDateUtils.normalizeTimestamp,
  formatDisplayTimestamp: window.WikiDateUtils.formatDisplayTimestamp,
  resolveEntryIngestedAt: window.WikiDateUtils.resolveEntryIngestedAt
};

if (API_BASE) {
  window.addEventListener("error", (event) => {
    clientLogService.send("error", { message: event.message, source: event.filename, line: event.lineno });
  });
  clientLogService.send("app-start", { href: location.href });
}

const wikiConfig = window.WikiConfig || {};
const templates = wikiConfig.templates || {};
const connectors = wikiConfig.connectors || [];
const investmentFieldTaxonomy = wikiConfig.investmentFieldTaxonomy || [];
const initialStateFactory = window.WikiAppInitialStateFactory;
const stateClient = window.WikiStateClient.create({
  storageKey: STORAGE_KEY,
  schemaVersion: STATE_SCHEMA_VERSION,
  apiBase: API_BASE,
  apiClient,
  getInitialRoute: getUiState,
  getInitialEntryId: () => getUiState().currentView === "wiki" ? getUiState().selectedEntryId : "",
  getSession: getActiveSession,
  createDefaultState: seedState,
  logger: browserLogger
});

let state = stateClient.loadState();
const initialUiState = initialStateFactory.createUiState(state);
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const appUtilityController = window.WikiAppUtilityController.create({
  query: $,
  apiBase: API_BASE,
  apiClient,
  nowIso: dates.nowIso,
  cssApi: window.CSS
});
const appViewModel = window.WikiAppViewModel.create({
  getState: getDisplayState,
  setState: setState,
  initialUiState,
  templates,
  canAccessView
});
Object.assign(refs, { appUtilityController, appViewModel, escapeHtml: formatters.escapeHtml, formatAuditTime });
window.WikiAppUiStateAccessors.installUiStateAccessors(appViewModel);

const appDelegates = window.WikiAppDelegateController.create({
  apiBase: API_BASE,
  appUtilityController,
  clientLogService,
  initialStateFactory,
  stateSchemaVersion: STATE_SCHEMA_VERSION,
  companyTaxonomy: investmentFieldTaxonomy,
  getRefs: () => ({
    ...refs,
    appViewModel,
    companyDirectoryLayout,
    isCurrentUserAdmin: appDelegates.isCurrentUserAdmin,
    renderWikiDirectoryRoute: appDelegates.renderWikiDirectoryRoute,
    escapeHtml: formatters.escapeHtml,
    formatAuditTime
  })
});
Object.assign(refs, appDelegates);

window.WikiAppRuntimeComposition.create({
  refs,
  delegates: appDelegates,
  query: $,
  queryAll: $$,
  documentRef: document,
  windowRef: window,
  nodeFilter: NodeFilter,
  requestAnimationFrameRef: requestAnimationFrame,
  localStorageRef: localStorage,
  apiBase: API_BASE,
  apiClient,
  ingestClient,
  wikiDirectoryClient,
  stateClient,
  uploaderCacheKey: UPLOADER_CACHE_KEY,
  lastUploaderKey: LAST_UPLOADER_KEY,
  authSessionHintKey: AUTH_SESSION_HINT_KEY,
  authCheckingMessage: AUTH_CHECKING_MESSAGE,
  authRequiredMessage: AUTH_REQUIRED_MESSAGE,
  appViewModel,
  wikiConfig,
  templates,
  connectors,
  investmentFieldTaxonomy,
  logger: browserLogger,
  formatters,
  formatAuditTime,
  dates,
  getState: () => state,
  setState,
  getDisplayState,
  getUiState,
  setUiState,
  getCurrentView: () => currentView,
  setCurrentView: (view) => { currentView = view; },
  getSelectedEntryId: () => selectedEntryId,
  setSelectedEntryId: (entryId) => { selectedEntryId = entryId; },
  getSelectedDraftId: () => selectedDraftId,
  setSelectedDraftId: (draftId) => { selectedDraftId = draftId; },
  getWikiDirectoryType: () => wikiDirectoryType,
  setWikiDirectoryType: (type) => { wikiDirectoryType = type; },
  getActiveEntrySourceType: () => activeEntrySourceType,
  readDirectoryLevel1: () => directoryLevel1,
  readDirectoryLevel2: () => directoryLevel2,
  readDirectoryLayout: () => directoryLayout,
  readCompanyDirectoryLevel1: () => companyDirectoryLevel1,
  readCompanyDirectoryLevel2: () => companyDirectoryLevel2,
  readCompanyDirectoryLayout: () => companyDirectoryLayout,
  readResearchGraphFilter: () => researchGraphFilter,
  canAccessView,
  alertUser: (message) => alert(message),
  confirmUser: (message) => confirm(message),
  navigateTo: (href) => { window.location.href = href; }
});

function getDisplayState() {
  return refs.personDirectoryModel?.withSeededPersonEntries?.(state) || state;
}

function getUiState() {
  return appViewModel.getUiState();
}

function setUiState(next = {}) {
  return appViewModel.setUiState(next);
}

function setState(nextState) {
  state = nextState;
}

function handleApiUnauthorized() {
  if (!API_BASE || !refs.authViewModel?.getAuthState?.().authenticated) return;
  refs.authController.rememberAuthSession(false);
  refs.authViewModel.setAuthState({ loading: false, authenticated: false, user: null, users: [], message: "登录已过期，请重新登录" });
  appViewModel.setBackendHydrated(false);
  refs.render();
}

function seedState() {
  return initialStateFactory.createDefaultState({
    schemaVersion: STATE_SCHEMA_VERSION,
    companyTaxonomy: investmentFieldTaxonomy
  });
}

function canAccessView(view) {
  return refs.appShellSupportController?.canAccessView(view)
    ?? (view !== "admin" || !API_BASE || refs.authViewModel?.getAuthState?.().loading || refs.isCurrentUserAdmin?.());
}
