"use strict";

const {
  createEntryVersionApiService: createEntryVersionApiServiceRaw
} = require("../../entry/entry-version-api-service.js");

function createEntryVersionApiService(options = {}) {
  return createEntryVersionApiServiceRaw({
    ...options,
    postgresWikiStore: adaptEntryVersionTestStore(options.postgresWikiStore)
  });
}

function adaptEntryVersionTestStore(store) {
  if (!store || typeof store !== "object" || typeof store.writeEntryRecord !== "function") return store;
  store.commitManualEntryCreation ||= async (payload) => commitThroughLegacyFake(store, payload);
  store.commitVersionedEntryMutation ||= async (payload) => commitThroughLegacyFake(store, payload);
  return store;
}

async function commitThroughLegacyFake(store, payload = {}) {
  const record = store.recordEntryVersionAndUpdatePointer || store.recordEntryVersion;
  const version = typeof record === "function"
    ? await record.call(store, {
        entry: payload.entry,
        actor: payload.actor,
        reason: payload.reason,
        source: payload.source
      })
    : { ok: true, id: "", versionNo: "" };
  if (version?.ok === false) return version;
  const versionedEntry = {
    ...payload.entry,
    ...(version?.id ? { currentVersionId: version.id } : {}),
    ...(version?.versionNo ? { currentVersionNo: version.versionNo } : {})
  };
  const write = await store.writeEntryRecord(versionedEntry);
  if (write?.ok === false) return write;
  return {
    ok: true,
    entryId: payload.entry?.id || "",
    entry: versionedEntry,
    versionId: version?.id || "",
    versionNo: version?.versionNo || ""
  };
}

module.exports = { adaptEntryVersionTestStore, createEntryVersionApiService };
