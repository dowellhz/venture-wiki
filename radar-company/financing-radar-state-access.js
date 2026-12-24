"use strict";

const { isDeepStrictEqual } = require("node:util");

const { createAuditRecorder } = require("../shared/service-decorators.js");
const { Result } = require("../shared/result.js");
const { reconcileRadarCandidatesWithEntries } = require("./state.js");
const { localRadarWriteError } = require("./financing-radar-storage-capabilities.js");
const { applyVerifiedCanonicalNames } = require("./candidate-canonical-name.js");
const { createLocalFinancingRadarStateAdapter } = require("../storage/local/financing-radar-state-adapter.js");

function createFinancingRadarStateAccess(deps = {}) {
  const postgresWikiStore = deps.postgresWikiStore;
  const stateStore = deps.stateStore;
  const stateAccess = deps.stateAccess;
  const audit = createAuditRecorder(deps.appendAuditEvent);
  const getRuntimeEnvValue = deps.getRuntimeEnvValue || (() => "");
  const actor = deps.actor || "financing-radar-worker";
  const localRadarStateAdapter = deps.localRadarStateAdapter || (stateAccess?.readState
    ? createLocalFinancingRadarStateAdapter({
      stateAccess,
      stateStore,
      appendAuditEvent: deps.appendAuditEvent,
      getRuntimeEnvValue,
      actor
    })
    : null);

  async function readReconciledState() {
    const state = await readRadarRuntimeState();
    if (postgresWikiStore?.isEnabled?.()) {
      if (!postgresWikiStore.patchFinancingRadarCandidate) throw new Error("Postgres 雷达对账缺少条件更新接口");
      return reconcilePersistedCandidates(state);
    }
    return state;
  }

  async function reconcilePersistedCandidates(state) {
    const candidates = state.financingRadar?.candidates || [];
    const reconciled = reconcileRadarCandidatesWithEntries(candidates, state.entries || [], { preserveRecords: true });
    let changed = 0;
    let conflicted = false;
    const committed = [];
    for (const [index, candidate] of candidates.entries()) {
      const next = reconciled[index];
      if (isDeepStrictEqual(candidate, next)) {
        committed.push(candidate);
        continue;
      }
      const patch = Object.fromEntries(Object.entries(next)
        .filter(([key, value]) => !isDeepStrictEqual(candidate[key], value)));
      const updated = await postgresWikiStore.patchFinancingRadarCandidate(candidate, patch);
      if (updated) {
        changed += 1;
        committed.push(updated);
      } else {
        conflicted = true;
      }
    }
    if (changed) await audit.record("financing.radar.reconciled", {
      actor: "融资雷达后台", candidates: changed
    });
    // Re-read once after conflicts, without replaying an old decision onto new state.
    if (conflicted) return readRadarRuntimeState();
    return { ...state, financingRadar: { ...state.financingRadar, candidates: committed } };
  }

  async function readRadarRuntimeState() {
    if (postgresWikiStore?.isEnabled?.()) {
      const readRadar = requirePostgresMethod("readFinancingRadarState");
      const readEntries = requirePostgresMethod("readCompanyEntryRefs");
      const [financingRadar, entries] = await Promise.all([
        readRadar(),
        readEntries()
      ]);
      return { financingRadar: financingRadar || {}, entries: Array.isArray(entries) ? entries : [] };
    }
    return requireLocalRadarStateAdapter(localRadarStateAdapter).readRuntimeState();
  }

  async function writeRadarScan(state, financingRadar, executionLease) {
    const radar = applyVerifiedCanonicalNames(financingRadar);
    if (postgresWikiStore?.isEnabled?.()) {
      if (!postgresWikiStore.writeFinancingRadarScan) throw new Error("Postgres 雷达扫描缺少增量写入接口");
      const result = await postgresWikiStore.writeFinancingRadarScan({
        expectedCandidates: state.financingRadar?.candidates || [],
        executionLease, candidates: radar.candidates || [], run: radar.runs?.[0], lookbackDays: radar.lookbackDays
      });
      if (!result.ok) throw Object.assign(new Error(result.error), { code: result.code });
      return result;
    }
    return writeRadarState(radar);
  }

  async function writeRadarState() {
    if (postgresWikiStore?.isEnabled?.()) {
      throw new Error("Postgres 雷达禁止整批状态回写，请使用候选条件更新或扫描事务");
    }
    throw localRadarWriteError("writeRadarState");
  }

  async function findEntryById(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return null;
    if (postgresWikiStore?.isEnabled?.()) {
      return requirePostgresMethod("readEntryById")(id);
    }
    return requireLocalRadarStateAdapter(localRadarStateAdapter).findEntryById(id);
  }

  async function readDraftById(draftId) {
    const id = String(draftId || "").trim();
    if (!id) return null;
    if (postgresWikiStore?.isEnabled?.()) {
      return requirePostgresMethod("readDraftById")(id);
    }
    return requireLocalRadarStateAdapter(localRadarStateAdapter).readDraftById(id);
  }

  async function readLatestCompanyDraftByTitle(title, qualityProfile = "") {
    const normalizedTitle = String(title || "").trim();
    if (!normalizedTitle) return null;
    if (postgresWikiStore?.isEnabled?.()) {
      return requirePostgresMethod("readLatestCompanyDraftByTitle")(normalizedTitle, qualityProfile);
    }
    return requireLocalRadarStateAdapter(localRadarStateAdapter)
      .readLatestCompanyDraftByTitle(normalizedTitle, qualityProfile);
  }

  async function readSourcesByIds(sourceIds = []) {
    const ids = Array.from(new Set((sourceIds || []).map((id) => String(id || "").trim()).filter(Boolean)));
    if (!ids.length) return [];
    if (postgresWikiStore?.isEnabled?.()) {
      return requirePostgresMethod("readSourcesByIds")(ids);
    }
    return requireLocalRadarStateAdapter(localRadarStateAdapter).readSourcesByIds(ids);
  }

  async function writeDraftRecord(draft = {}) {
    if (!draft?.id) return Result.fail("draft required");
    if (postgresWikiStore?.isEnabled?.()) {
      return requirePostgresMethod("writeDraftRecord")(draft);
    }
    throw localRadarWriteError("writeDraftRecord");
  }

  function requirePostgresMethod(name) {
    if (typeof postgresWikiStore?.[name] !== "function") throw Object.assign(
      new Error(`Postgres 雷达缺少权威存储接口 ${name}，禁止回退到旧快照`),
      { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE", capability: name }
    );
    return postgresWikiStore[name].bind(postgresWikiStore);
  }

  return {
    findEntryById,
    readDraftById,
    readLatestCompanyDraftByTitle,
    readSourcesByIds,
    readRadarRuntimeState,
    readReconciledState,
    writeDraftRecord,
    writeRadarScan,
    writeRadarState
  };
}

function requireLocalRadarStateAdapter(localRadarStateAdapter) {
  if (!localRadarStateAdapter) throw new Error("localRadarStateAdapter is required when financing radar Postgres state store is unavailable");
  return localRadarStateAdapter;
}

module.exports = {
  createFinancingRadarStateAccess
};
