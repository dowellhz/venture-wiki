const { createPostgresLintSourceWriter } = require("../storage/postgres/postgres-lint-source-writer.js");
"use strict";
const { createPostgresLintEntryWriter } = require("../storage/postgres/postgres-lint-entry-writer.js");

function createClientStateReader({ postgresWikiStore, readState }) {
  return async () => {
    if (postgresWikiStore?.isEnabled?.() && postgresWikiStore.readClientState) {
      const state = await postgresWikiStore.readClientState();
      if (state) return state;
    }
    return readState();
  };
}

function createWorkerQaStateReader({ postgresWikiStore, readState }) {
  return async ({ entryId, question } = {}) => {
    const postgresEnabled = postgresWikiStore?.isEnabled?.();
    const id = String(entryId || "").trim();
    if (postgresEnabled && id && postgresWikiStore.readEntryById && postgresWikiStore.readSourcesByIds) {
      const entry = await postgresWikiStore.readEntryById(id);
      if (!entry) return { entries: [], sources: [], financingRadar: {} };
      const sources = await postgresWikiStore.readSourcesByIds(entry.sourceIds || []);
      return { entries: [entry], sources, financingRadar: {} };
    }
    if (postgresEnabled && postgresWikiStore.searchEntriesByText && postgresWikiStore.readSourcesByIds) {
      const entries = (await postgresWikiStore.searchEntriesByText(String(question || ""), { limit: 8 }) || [])
        .filter((entry) => entry?.status === "已发布")
        .slice(0, 8);
      const sourceIds = Array.from(new Set(entries.flatMap((entry) => entry.sourceIds || [])));
      const sources = sourceIds.length ? await postgresWikiStore.readSourcesByIds(sourceIds) : [];
      return { entries, sources, financingRadar: {} };
    }
    return readState();
  };
}

function createLintConfigAccess({ postgresWikiStore, stateStore, readState, writeState }) {
  return {
    read: async () => postgresWikiStore?.isEnabled?.() && postgresWikiStore.readLintConfig
      ? await postgresWikiStore.readLintConfig()
      : (await readState())?.lintConfig || {},
    write: async (lintConfig) => {
      const nextConfig = lintConfig || {};
      if (postgresWikiStore?.isEnabled?.() && postgresWikiStore.writeLintConfig) {
        await postgresWikiStore.writeLintConfig(nextConfig);
        const fileState = await stateStore.readState();
        fileState.lintConfig = nextConfig;
        await stateStore.writeState(fileState, { skipAfterWrite: true });
        return nextConfig;
      }
      const state = await readState();
      state.lintConfig = nextConfig;
      await writeState(state);
      return nextConfig;
    }
  };
}

function createWorkerLintStateAccess({ postgresWikiStore } = {}) {
  const postgresEnabled = Boolean(postgresWikiStore?.isEnabled?.());
  if (!postgresEnabled) return { requireTargetedRunPersistence: false };
  return {
    readLintScanState: typeof postgresWikiStore.readLintScanState === "function"
      ? (...args) => postgresWikiStore.readLintScanState(...args)
      : null,
    readLintApplyState: typeof postgresWikiStore.readLintState === "function"
      ? (...args) => postgresWikiStore.readLintState(...args)
      : null,
    writeLintState: typeof postgresWikiStore.writeLintState === "function"
      ? (...args) => postgresWikiStore.writeLintState(...args)
      : null,
    writeEntryRecord: createPostgresLintEntryWriter({ commitLintApplyTarget: postgresWikiStore.commitLintApplyTarget }),
    writeSourceRecord: createPostgresLintSourceWriter({ commitLintApplyTarget: postgresWikiStore.commitLintApplyTarget }),
    requireTargetedRunPersistence: true
  };
}

module.exports = {
  createClientStateReader,
  createLintConfigAccess,
  createWorkerLintStateAccess,
  createWorkerQaStateReader
};
