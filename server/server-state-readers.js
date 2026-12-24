const { compactLintScanSource } = require("../storage/postgres/postgres-lint-utils.js");
const { createPostgresLintSourceWriter } = require("../storage/postgres/postgres-lint-source-writer.js");
const { createPostgresLintEntryWriter } = require("../storage/postgres/postgres-lint-entry-writer.js");
const { createEmptyState } = require("../storage/state/state-store.js");
const { hydrateSourceContent, hydrateSourcesContent } = require("../storage/source/source-content-hydrator.js");
const { createAuthStateAccess } = require("../auth/auth-state-access.js");
const { extractCompanyProfileLookupText } = require("../qa/company-resolver.js");
const { buildQaLocalSearchQueries } = require("../qa/local-search-query.js");
const { looksLikeFinancingRadarQuestion } = require("../qa/radar-answerer.js");
const { compactDraftReviewContext } = require("../entry/draft-review-context.js");

function createServerStateAccess({
  stateStore,
  sourceContentStore,
  postgresBackedStateAccess,
  postgresWikiStore,
  featureFlags,
  runtimeRefs,
  featureFlagKey
} = {}) {
  const readState = postgresBackedStateAccess.readState;
  const writeState = async (...args) => postgresBackedStateAccess.writeState(await stateStore.externalizeState(args[0]));

  function isPostgresStorageEnabled() {
    return featureFlags.isEnabled(featureFlagKey);
  }

  const authStateAccess = createAuthStateAccess({
    isPostgresStorageEnabled,
    postgresWikiStore,
    stateStore
  });

  async function readClientState() {
    if (isPostgresStorageEnabled()) {
      requirePostgresMethod(postgresWikiStore, "readClientState");
      const state = await postgresWikiStore.readClientState();
      if (state) return state;
      throw new Error("Postgres client state is unavailable");
    }
    return toClientState(await readState(null));
  }

  async function readClientStateCore() {
    if (isPostgresStorageEnabled()) {
      requirePostgresMethod(postgresWikiStore, "readClientStateCore");
      const state = await postgresWikiStore.readClientStateCore();
      if (state) return state;
      throw new Error("Postgres client core state is unavailable");
    }
    return toClientStateCore(await readState(null));
  }

  async function readEntryPdfBundle(entryId) {
    if (isPostgresStorageEnabled()) {
      requirePostgresMethods(postgresWikiStore, ["readEntryById", "readSourcesByIds", "readCompanyEntryRefs"]);
      const entry = await postgresWikiStore.readEntryById(entryId);
      if (!entry) return { state: { entries: [], sources: [] }, entry: null };
      const [rawSources, companyEntries] = await Promise.all([
        postgresWikiStore.readSourcesByIds(entry.sourceIds || []),
        postgresWikiStore.readCompanyEntryRefs()
      ]);
      const sources = await hydrateSourcesContent(rawSources, sourceContentStore);
      return { entry, state: { entries: mergeEntryRefs(companyEntries, entry), sources } };
    }
    const state = await readState();
    const entry = (state.entries || []).find((item) => item.id === entryId);
    if (!entry) return { state, entry };
    const sourceIds = new Set(entry.sourceIds || []);
    const sources = await hydrateSourcesContent((state.sources || []).filter((source) => sourceIds.has(source.id)), sourceContentStore);
    return { state: { ...state, sources }, entry };
  }

  async function readSourceById(sourceId) {
    if (isPostgresStorageEnabled()) {
      requirePostgresMethod(postgresWikiStore, "readSourcesByIds");
      const source = (await postgresWikiStore.readSourcesByIds([sourceId]))[0] || null;
      return hydrateSourceContent(source, sourceContentStore);
    }
    const state = await readState();
    return hydrateSourceContent((state.sources || []).find((item) => item.id === String(sourceId || "")) || null, sourceContentStore);
  }

  async function readQaState({ entryId, question } = {}) {
    if (!entryId) return readQaStateWithoutEntry(question);
    if (isPostgresStorageEnabled()) {
      requirePostgresMethods(postgresWikiStore, ["readEntryById", "readSourcesByIds"]);
      const entry = await postgresWikiStore.readEntryById(entryId);
      if (!entry) return { entries: [], sources: [], financingRadar: {} };
      const sources = await hydrateSourcesContent(await postgresWikiStore.readSourcesByIds(entry.sourceIds || []), sourceContentStore);
      return { entries: [entry], sources, financingRadar: {} };
    }
    const state = await readState();
    const entry = (state.entries || []).find((item) => item.id === entryId);
    if (!entry) return { entries: [], sources: [], financingRadar: state.financingRadar || {} };
    const sourceIds = new Set(entry.sourceIds || []);
    const sources = await hydrateSourcesContent((state.sources || []).filter((source) => sourceIds.has(source.id)), sourceContentStore);
    return { ...state, entries: [entry], sources };
  }

  async function readQaStateWithoutEntry(question) {
    const postgresEnabled = isPostgresStorageEnabled();
    if (looksLikeFinancingRadarQuestion(question) && isPostgresStorageEnabled() && postgresWikiStore.readFinancingRadarStatusState) {
      const radarState = await postgresWikiStore.readFinancingRadarStatusState();
      return {
        financingRadar: radarState.financingRadar || {},
        entries: Array.isArray(radarState.entries) ? radarState.entries : [],
        sources: []
      };
    }
    if (isPostgresStorageEnabled() && postgresWikiStore.searchEntriesByText && postgresWikiStore.readSourcesByIds) {
      const directLookup = extractCompanyProfileLookupText(question);
      const entries = await searchQaEntries(question, directLookup);
      if (entries.length) {
        const sourceIds = Array.from(new Set(entries.flatMap((entry) => entry.sourceIds || [])));
        const sources = await hydrateSourcesContent(await postgresWikiStore.readSourcesByIds(sourceIds), sourceContentStore);
        return { entries, sources, financingRadar: {} };
      }
    }
    if (postgresEnabled) return { entries: [], sources: [], financingRadar: {} };
    return readState();
  }

  async function searchQaEntries(question, directLookup) {
    const entries = [];
    const seenEntryIds = new Set();
    for (const query of buildQaLocalSearchQueries(question, { directLookup })) {
      const matches = await postgresWikiStore.searchEntriesByText(query, { limit: directLookup && query === directLookup ? 5 : 8 });
      for (const entry of matches || []) {
        if (entry?.status !== "已发布" || seenEntryIds.has(entry.id)) continue;
        if (directLookup && query === directLookup && entry.type !== "公司") continue;
        seenEntryIds.add(entry.id);
        entries.push(entry);
        if (entries.length >= 8) break;
      }
      if (entries.length >= 8) break;
    }
    return entries;
  }

  const lintAccess = createLintAccess({ stateStore, readState, writeState, postgresWikiStore, isPostgresStorageEnabled });
  Object.assign(runtimeRefs, { readState, writeState });
  return {
    ...lintAccess,
    isPostgresStorageEnabled,
    mutateAuthState: authStateAccess.mutateAuthState,
    readAuthState: authStateAccess.readAuthState,
    readClientState,
    readClientStateCore,
    readEntryPdfBundle,
    readQaState,
    readSourceById,
    readState,
    writeAuthState: authStateAccess.writeAuthState,
    writeState
  };
}

function createLintAccess({ stateStore, readState, postgresWikiStore, isPostgresStorageEnabled }) {
  async function readLintConfigState() {
    if (isPostgresStorageEnabled()) return requireAndCall(postgresWikiStore, "readLintConfig");
    return (await stateStore.readState())?.lintConfig || {};
  }
  async function writeLintConfigState(lintConfig) {
    const nextConfig = lintConfig || {};
    if (isPostgresStorageEnabled()) {
      requirePostgresMethod(postgresWikiStore, "writeLintConfig");
      await postgresWikiStore.writeLintConfig(nextConfig);
      return nextConfig;
    }
    const fileState = await stateStore.readState();
    fileState.lintConfig = nextConfig;
    await stateStore.writeState(fileState);
    return nextConfig;
  }
  async function writeLintState(lintState = {}, options = {}) {
    const nextLintState = pickLintState(lintState);
    if (isPostgresStorageEnabled()) {
      requirePostgresMethod(postgresWikiStore, "writeLintState");
      await postgresWikiStore.writeLintState(nextLintState, { merge: options.merge === true });
      return nextLintState;
    }
    const fileState = await stateStore.readState();
    Object.assign(fileState, nextLintState);
    await stateStore.writeState(fileState);
    return nextLintState;
  }
  return {
    readLintApplyState: async () => isPostgresStorageEnabled()
      ? requireAndCall(postgresWikiStore, "readLintState")
      : readState(),
    readLintApplyTarget: createReadLintApplyTarget(postgresWikiStore, isPostgresStorageEnabled),
    readLintConfigState,
    readLintScanState: async (options = {}) => isPostgresStorageEnabled()
      ? requireAndCall(postgresWikiStore, "readLintScanState", options)
      : readState(),
    writeLintEntryRecord: isPostgresStorageEnabled()
      ? createPostgresLintEntryWriter({ commitLintApplyTarget: postgresWikiStore.commitLintApplyTarget })
      : null,
    writeLintSourceRecord: isPostgresStorageEnabled()
      ? createPostgresLintSourceWriter({ commitLintApplyTarget: postgresWikiStore.commitLintApplyTarget })
      : null,
    writeLintApplyTarget: createWriteLintApplyTarget(postgresWikiStore, isPostgresStorageEnabled),
    writeLintConfigState,
    writeLintState
  };
}

function requirePostgresMethod(store, name) {
  if (typeof store?.[name] !== "function") {
    throw new Error(`Postgres repository method ${name} is required; full-state fallback is disabled`);
  }
}

function requirePostgresMethods(store, names) {
  for (const name of names) requirePostgresMethod(store, name);
}

async function requireAndCall(store, name, ...args) {
  requirePostgresMethod(store, name);
  const result = await store[name](...args);
  if (result == null) throw new Error(`Postgres repository method ${name} returned no state`);
  return result;
}

function createReadLintApplyTarget(postgresWikiStore, isPostgresStorageEnabled) {
  return isPostgresStorageEnabled() && postgresWikiStore.readSourceById && postgresWikiStore.readEntryById && postgresWikiStore.readSourcesByIds
    ? async ({ finding }) => {
      if (finding.targetType === "source") {
        const source = await postgresWikiStore.readSourceById(finding.targetId);
        return { entries: [], sources: source ? [compactLintScanSource(source)] : [] };
      }
      if (finding.targetType === "entry") {
        const entry = await postgresWikiStore.readEntryById(finding.targetId);
        const sources = entry ? await postgresWikiStore.readSourcesByIds(entry.sourceIds || []) : [];
        return { entries: entry ? [entry] : [], sources };
      }
      return { entries: [], sources: [] };
    }
    : null;
}

function createWriteLintApplyTarget(postgresWikiStore, isPostgresStorageEnabled) {
  return isPostgresStorageEnabled() && postgresWikiStore.commitLintApplyTarget
    ? async ({ finding, state, lintState, expectedRevision, expectedSourceVersions, expectedFinding, remediationOutcome, entryChanged }) => {
      if (finding.targetType === "source") {
        if (!postgresWikiStore.commitLintApplyTarget) throw new Error("Versioned source write is unavailable");
        const source = (state.sources || []).find(item => item.id === finding.targetId);
        return postgresWikiStore.commitLintApplyTarget({ finding, state, ...(lintState ? { lintState } : {}),
          expectedSourceVersion: source?.lintSourceVersion || "" });
      }
      if (expectedRevision !== undefined) {
        if (!postgresWikiStore.commitLintApplyTarget) throw new Error("Versioned lint write is unavailable");
        return postgresWikiStore.commitLintApplyTarget({ finding, state, expectedRevision, ...(expectedSourceVersions === undefined ? {} : { expectedSourceVersions }), ...(expectedFinding ? { expectedFinding, remediationOutcome, entryChanged } : {}) });
      }
      if (lintState) return postgresWikiStore.commitLintApplyTarget({ finding, state, lintState });
      throw new Error("Versioned lint write is unavailable");
    }
    : null;
}

function toClientState(state) {
  const value = state && typeof state === "object" ? state : createEmptyState();
  return {
    schemaVersion: value.schemaVersion || "",
    entries: Array.isArray(value.entries) ? value.entries : [],
    drafts: Array.isArray(value.drafts) ? value.drafts : [],
    sources: Array.isArray(value.sources) ? value.sources : [],
    pipeline: Array.isArray(value.pipeline) ? value.pipeline : [],
    companyTaxonomy: Array.isArray(value.companyTaxonomy) ? value.companyTaxonomy : [],
    usCompanyEntries: Array.isArray(value.usCompanyEntries) ? value.usCompanyEntries : [],
    lintConfig: value.lintConfig || {},
    lintHealth: value.lintHealth || {},
    financingRadar: value.financingRadar || {}
  };
}

function toClientStateCore(state) {
  const value = state && typeof state === "object" ? state : createEmptyState();
  const entries = Array.isArray(value.entries) ? value.entries : [];
  const drafts = Array.isArray(value.drafts) ? value.drafts : [];
  const sources = Array.isArray(value.sources) ? value.sources : [];
  const pipeline = Array.isArray(value.pipeline) ? value.pipeline : [];
  return {
    schemaVersion: value.schemaVersion || "",
    entries: entries.map(compactDirectoryEntry).filter(Boolean),
    drafts: drafts.map(compactDirectoryDraft).filter(Boolean),
    sources: [],
    pipeline: [],
    counts: { entries: entries.length, drafts: drafts.length, sources: sources.length, pipeline: pipeline.length },
    companyTaxonomy: Array.isArray(value.companyTaxonomy) ? value.companyTaxonomy : [],
    usCompanyEntries: Array.isArray(value.usCompanyEntries) ? value.usCompanyEntries : [],
    financingRadar: value.financingRadar || {},
    __core: true
  };
}

function compactDirectoryEntry(entry = {}) {
  if (!entry?.id) return null;
  return {
    id: entry.id, title: entry.title || "", type: entry.type || "", status: entry.status || "",
    summary: entry.summary || "", companyAliases: entry.companyAliases || "", ingestedAt: entry.ingestedAt || "",
    createdAt: entry.createdAt || "", updatedAt: entry.updatedAt || "", watch: Boolean(entry.watch),
    renderMode: entry.renderMode || "", researchTemplate: entry.researchTemplate || "",
    researchPlan: compactResearchPlan(entry.researchPlan),
    sections: pickObjectFields(entry.sections, ["投资领域", "公司阶段"]),
    companyIntroData: { basicInfo: entry.companyIntroData?.basicInfo || {}, financing: entry.companyIntroData?.financing || null },
    __compact: true
  };
}

function compactDirectoryDraft(draft = {}) {
  if (!draft?.id) return null;
  return {
    id: draft.id, title: draft.title || "", type: draft.type || "", summary: draft.summary || "",
    status: draft.status || "", createdAt: draft.createdAt || "", updatedAt: draft.updatedAt || "",
    reviewStatus: draft.reviewStatus || "", quality: compactDraftReviewContext(draft), entryId: draft.entryId || ""
  };
}

function pickLintState(state = {}) {
  return {
    lintFindings: Array.isArray(state.lintFindings) ? state.lintFindings : [],
    lintExecutions: Array.isArray(state.lintExecutions) ? state.lintExecutions : [],
    lintRuns: Array.isArray(state.lintRuns) ? state.lintRuns : [],
    lintHealth: state.lintHealth || {}
  };
}

function compactResearchPlan(value = {}) {
  if (!value || typeof value !== "object") return null;
  return {
    engine: value.engine || "", template: value.template || "", templateLabel: value.templateLabel || "",
    renderMode: value.renderMode || "", sourceCount: value.sourceCount || 0, quality: value.quality || null
  };
}

function pickObjectFields(value = {}, fields = []) {
  if (!value || typeof value !== "object") return {};
  return fields.reduce((result, field) => {
    if (Object.prototype.hasOwnProperty.call(value, field)) result[field] = value[field];
    return result;
  }, {});
}

function mergeEntryRefs(entries, entry) {
  const list = Array.isArray(entries) ? entries.slice() : [];
  if (!entry?.id) return list;
  const index = list.findIndex((item) => item.id === entry.id);
  if (index >= 0) list[index] = { ...list[index], ...entry };
  else list.push(entry);
  return list;
}

module.exports = {
  createLintAccess,
  createServerStateAccess,
  pickLintState,
  toClientState,
  toClientStateCore
};
