const { Result } = require("../shared/result.js");
const { createEntryVersionQueryService } = require("./entry-version-query-service.js");

const { ENTRY_STATES, ensureEntryStatus, setInitialEntryStatus } = require("./entry-state-machine.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const {
  wantsCompactEntryMutationResponse
} = require("../shared/entry-mutation-response.js");

function createEntryVersionApiService({
  appendAuditEvent = async () => {},
  postgresWikiStore,
  readClientState = null,
  eventBus = null,
  resolveEntityBeforeCreate = null,
  companyDirectoryUpdateService = null
}) {
  const audit = createAuditRecorder(appendAuditEvent);

  function canUseEntryRepository() {
    return Boolean(postgresWikiStore?.readEntryById && postgresWikiStore?.commitVersionedEntryMutation);
  }

  async function readEntryMutationState(entryId) {
    if (canUseEntryRepository()) {
      return { state: null, entry: await postgresWikiStore.readEntryById(entryId), repositoryBacked: true };
    }
    return { state: null, entry: null, repositoryBacked: false, repositoryUnavailable: true };
  }

  async function readResponseState(fallbackEntry = null) {
    if (readClientState) return await readClientState();
    return {
      entries: fallbackEntry ? [fallbackEntry] : [],
      sources: [],
      drafts: [],
      pipeline: []
    };
  }

  const recordEntryVersionFromState = createEntryVersionRecorder({
    postgresWikiStore,
    audit
  });
  const versionQueries = createEntryVersionQueryService({ store: postgresWikiStore });

  async function updateEntry(payload = {}) {
    const entryId = String(payload.entryId || "").trim();
    const mutation = await readEntryMutationState(entryId);
    const { entry, repositoryUnavailable } = mutation;
    if (repositoryUnavailable) return Result.fail("Entry repository not enabled", { state: await readResponseState() });
    if (!entry) return Result.fail("Entry not found", { state: await readResponseState() });
    const patch = payload.patch || {};
    const editableKeys = ["title", "type", "summary", "companyIntro", "companyIntroData", "sections", "formattedSections", "companyAliases", "tags", "personProfile", "personFacts", "evidence"];
    for (const key of editableKeys) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) entry[key] = patch[key];
    }
    if (companyDirectoryUpdateService?.refreshAfterPatch) {
      const classification = await companyDirectoryUpdateService.refreshAfterPatch({
        entry,
        patch,
        actor: payload.actor || "当前用户"
      });
      if (!classification?.ok) {
        return Result.fail(classification?.error || "公司主营分类更新失败", {
          state: await readResponseState()
        });
      }
    }
    ensureEntryStatus(entry, ENTRY_STATES.PUBLISHED);
    entry.updatedAt = new Date().toISOString();
    entry.versions = entry.versions || [];
    entry.versions.unshift({ at: entry.updatedAt, by: payload.actor || "当前用户", reason: payload.reason || "人工编辑已发布内容" });
    const writeResult = await postgresWikiStore.commitVersionedEntryMutation({
      entry,
      actor: payload.actor || "当前用户",
      reason: payload.reason || "人工编辑已发布内容",
      source: "manual_edit",
      changedFields: Object.keys(patch)
    });
    if (writeResult?.ok === false) return writeResult;
    Object.assign(entry, writeResult.entry || {});
    await audit.record("entry.update", {
      actor: payload.actor || "当前用户",
      entryId: entry.id,
      title: entry.title,
      reason: payload.reason || "人工编辑已发布内容"
    });
    await emitEntryUpdated(entry, payload.actor || "当前用户", payload.reason || "人工编辑已发布内容");
    return { ok: true, entryId: entry.id, state: await readResponseState(entry) };
  }

  async function createEntry(payload = {}) {
    const compactResponse = wantsCompactEntryMutationResponse(payload);
    const actor = payload.actor || "当前用户";
    const reason = payload.reason || "人工创建条目";
    const now = new Date().toISOString();
    const entry = normalizeCreatedEntry(payload.entry || {}, { now, actor, reason });
    if (!entry.id || !entry.title || !entry.type) {
      return Result.fail("entry id, title and type required", { state: await readResponseState() });
    }
    if (!postgresWikiStore?.readEntryById || !postgresWikiStore?.commitManualEntryCreation) {
      return Result.fail("Entry repository not enabled", { state: await readResponseState() });
    }
    const existing = await postgresWikiStore.readEntryById(entry.id);
    if (existing) return Result.fail("Entry already exists", { state: await readResponseState() });
    const identityResolution = await resolveManualEntryIdentity({ entry, resolveEntityBeforeCreate });
    if (!identityResolution.ok) {
      return Result.fail(identityResolution.error, {
        code: identityResolution.code,
        identityResolution: identityResolution.identityResolution,
        retainedEntry: entry,
        contentRetained: true,
        state: await readResponseState()
      });
    }
    const result = await postgresWikiStore.commitManualEntryCreation({
      entry,
      actor,
      reason,
      source: "manual_create",
      changedFields: ["create"]
    });
    if (result?.ok === false) return Result.fail(result.error || "Entry write failed", { state: await readResponseState() });
    Object.assign(entry, result.entry || {});
    await audit.record("entry.create", { actor, entryId: entry.id, title: entry.title, type: entry.type, reason });
    await emitEntryUpdated(entry, actor, reason);
    return {
      ok: true,
      entryId: entry.id,
      ...(compactResponse ? {} : { state: await readResponseState(entry) })
    };
  }

  async function restoreEntryVersion(payload = {}) {
    if (!postgresWikiStore?.getEntryVersion) return Result.fail("版本存储未启用");
    const version = await postgresWikiStore.getEntryVersion(payload.versionId);
    if (!version) return Result.fail("Version not found");
    const mutation = await readEntryMutationState(version.entryId);
    const { entry, repositoryUnavailable } = mutation;
    if (repositoryUnavailable) return Result.fail("Entry repository not enabled", { state: await readResponseState() });
    if (!entry) return Result.fail("Entry not found", { state: await readResponseState() });
    applyEntrySnapshot(entry, version.snapshot);
    const actor = payload.actor || "当前用户";
    const reason = `从 v${version.versionNo} 回滚`;
    entry.versions = entry.versions || [];
    entry.versions.unshift({ at: entry.updatedAt, by: actor, reason });
    const writeResult = await postgresWikiStore.commitVersionedEntryMutation({
      entry,
      actor,
      reason,
      source: "restore",
      changedFields: ["version_restore"]
    });
    if (writeResult?.ok === false) return writeResult;
    Object.assign(entry, writeResult.entry || {});
    if (postgresWikiStore?.replaceEntrySourceLinks && Array.isArray(version.snapshot?.sourceIds)) {
      const sourceResult = await postgresWikiStore.replaceEntrySourceLinks(entry.id, version.snapshot.sourceIds);
      if (sourceResult?.ok === false) throw new Error(sourceResult.error || "Entry source link restore failed");
      entry.sourceIds = [...version.snapshot.sourceIds];
    }
    const recorded = { versionNo: writeResult.versionNo };
    await audit.record("entry.version.restore", {
      actor,
      entryId: entry.id,
      restoredVersionId: version.id,
      restoredVersionNo: version.versionNo,
      newVersionNo: recorded?.versionNo || ""
    });
    await emitEntryUpdated(entry, actor, reason);
    return { ok: true, entryId: entry.id, restoredVersionNo: version.versionNo, state: await readResponseState(entry) };
  }

  async function restoreEntryVersionField(payload = {}) {
    if (!postgresWikiStore?.getEntryVersion) return Result.fail("版本存储未启用");
    const version = await postgresWikiStore.getEntryVersion(payload.versionId);
    if (!version) return Result.fail("Version not found");
    const field = normalizeVersionField(payload.field || {});
    if (!field) return Result.fail("Unsupported field");
    const value = readSnapshotField(version.snapshot, field);
    if (value === undefined) return Result.fail("历史版本没有这个字段");
    const mutation = await readEntryMutationState(version.entryId);
    const { entry, repositoryUnavailable } = mutation;
    if (repositoryUnavailable) return Result.fail("Entry repository not enabled", { state: await readResponseState() });
    if (!entry) return Result.fail("Entry not found", { state: await readResponseState() });
    writeEntryField(entry, field, value);
    ensureEntryStatus(entry, ENTRY_STATES.PUBLISHED);
    entry.updatedAt = new Date().toISOString();
    const actor = payload.actor || "当前用户";
    const label = field.kind === "section" ? field.title : versionFieldLabel(field.kind);
    const reason = `恢复字段：${label}，从 v${version.versionNo}`;
    entry.versions = entry.versions || [];
    entry.versions.unshift({ at: entry.updatedAt, by: actor, reason });
    const writeResult = await postgresWikiStore.commitVersionedEntryMutation({
      entry,
      actor,
      reason,
      source: "field_restore",
      changedFields: [label]
    });
    if (writeResult?.ok === false) return writeResult;
    Object.assign(entry, writeResult.entry || {});
    const recorded = { versionNo: writeResult.versionNo };
    await audit.record("entry.version.field_restore", {
      actor,
      entryId: entry.id,
      restoredVersionId: version.id,
      restoredVersionNo: version.versionNo,
      newVersionNo: recorded?.versionNo || "",
      field
    });
    await emitEntryUpdated(entry, actor, reason);
    return { ok: true, entryId: entry.id, field, restoredVersionNo: version.versionNo, state: await readResponseState(entry) };
  }

  async function emitEntryUpdated(entry, actor, reason) {
    if (!eventBus?.emit || !entry?.id) return;
    await eventBus.emit(ENTRY_EVENTS.UPDATED, {
      actor,
      reason,
      entry,
      entryId: entry.id,
      title: entry.title || "",
      type: entry.type || ""
    });
  }

  return {
    updateEntry,
    createEntry,
    listEntryVersions: versionQueries.listEntryVersions,
    getEntryVersion: versionQueries.getEntryVersion,
    compareEntryVersion: versionQueries.compareEntryVersion,
    restoreEntryVersion,
    restoreEntryVersionField,
    recordEntryVersionFromState
  };
}

async function resolveManualEntryIdentity({ entry, resolveEntityBeforeCreate }) {
  if (!["公司", "人物"].includes(entry?.type) || typeof resolveEntityBeforeCreate !== "function") {
    return Result.ok({ skipped: true });
  }
  const resolution = await resolveEntityBeforeCreate({
    entityType: entry.type === "公司" ? "company" : "person",
    name: entry.title,
    aliases: [
      ...(Array.isArray(entry.aliases) ? entry.aliases : []),
      ...(Array.isArray(entry.companyAliases) ? entry.companyAliases : []),
      ...(Array.isArray(entry.personProfile?.aliases) ? entry.personProfile.aliases : [])
    ],
    scopeKey: entry.type === "公司" ? "cn:manual-entry" : "resource:manual-entry",
    subjectType: "manual_entry_create",
    subjectId: entry.id,
    subjectRevision: String(entry.entryRevision ?? entry.updatedAt ?? entry.createdAt ?? "initial"),
    record: entry,
    evidence: { actor: entry.owner || "", entryType: entry.type }
  });
  if (!resolution?.ok) return Result.fail(resolution?.error || "entity identity resolution failed", {
    code: resolution?.code || "IDENTITY_RESOLUTION_FAILED",
    identityResolution: resolution
  });
  if (resolution.allowCreate) return Result.ok({ identityResolution: resolution });
  return Result.fail(resolution.decision?.reason || "entity identity requires review", {
    code: resolution.requiresManualReview
      ? "IDENTITY_MANUAL_REVIEW_REQUIRED"
      : "IDENTITY_EXISTING_ENTITY",
    identityResolution: resolution
  });
}

function normalizeCreatedEntry(entry = {}, { now, actor, reason } = {}) {
  const safeEntry = entry && typeof entry === "object" ? entry : {};
  return {
    ...safeEntry,
    id: String(safeEntry.id || "").trim(),
    title: String(safeEntry.title || "").trim(),
    type: String(safeEntry.type || "").trim(),
    status: setInitialEntryStatus({}, safeEntry.status || ENTRY_STATES.DRAFT).status,
    owner: safeEntry.owner || actor || "当前用户",
    createdAt: safeEntry.createdAt || now,
    ingestedAt: safeEntry.ingestedAt || safeEntry.createdAt || now,
    updatedAt: now,
    watch: Boolean(safeEntry.watch),
    summary: String(safeEntry.summary || "").trim(),
    companyIntro: String(safeEntry.companyIntro || "").trim(),
    sections: safeEntry.sections && typeof safeEntry.sections === "object" ? safeEntry.sections : {},
    tags: Array.isArray(safeEntry.tags) ? safeEntry.tags : [safeEntry.type || "条目"],
    sourceIds: Array.isArray(safeEntry.sourceIds) ? safeEntry.sourceIds : [],
    timeline: Array.isArray(safeEntry.timeline) ? safeEntry.timeline : [{ date: String(new Date(now).getFullYear()), text: reason || "人工创建条目" }],
    versions: Array.isArray(safeEntry.versions) && safeEntry.versions.length
      ? safeEntry.versions
      : [{ at: now, by: actor || "当前用户", reason: reason || "人工创建条目" }]
  };
}

function applyEntrySnapshot(entry, snapshot = {}) {
  const preserved = {
    id: entry.id,
    createdAt: entry.createdAt,
    ingestedAt: entry.ingestedAt,
    versions: entry.versions || []
  };
  const classificationPatch = Object.prototype.hasOwnProperty.call(
    snapshot,
    "directoryCategoryClassification"
  )
    ? { directoryCategoryClassification: snapshot.directoryCategoryClassification || null }
    : {};
  Object.assign(entry, {
    ...entry,
    title: snapshot.title || entry.title,
    type: snapshot.type || entry.type,
    status: snapshot.status || entry.status || "已发布",
    summary: snapshot.summary || "",
    companyIntro: snapshot.companyIntro || "",
    companyIntroData: snapshot.companyIntroData || null,
    sections: snapshot.sections || {},
    formattedSections: snapshot.formattedSections || {},
    citations: snapshot.citations || {},
    sourceIds: Array.isArray(snapshot.sourceIds) ? snapshot.sourceIds : (entry.sourceIds || []),
    companyAliases: Array.isArray(snapshot.companyAliases) ? snapshot.companyAliases : (entry.companyAliases || []),
    tags: Array.isArray(snapshot.tags) ? snapshot.tags : (entry.tags || []),
    ...classificationPatch,
    ...preserved,
    updatedAt: new Date().toISOString()
  });
}

function normalizeVersionField(field = {}) {
  const kind = String(field.kind || "").trim();
  if (["summary", "companyIntro", "companyIntroData", "aliases"].includes(kind)) return { kind };
  if (kind === "section") {
    const title = String(field.title || "").trim();
    if (!title) return null;
    return { kind, title };
  }
  return null;
}

function readSnapshotField(snapshot = {}, field = {}) {
  if (field.kind === "summary") return snapshot.summary || "";
  if (field.kind === "companyIntro") return snapshot.companyIntro || "";
  if (field.kind === "companyIntroData") return snapshot.companyIntroData || null;
  if (field.kind === "aliases") return Array.isArray(snapshot.companyAliases) ? snapshot.companyAliases : [];
  if (field.kind === "section") return snapshot.sections?.[field.title];
  return undefined;
}

function writeEntryField(entry, field, value) {
  if (field.kind === "summary") entry.summary = String(value || "");
  else if (field.kind === "companyIntro") entry.companyIntro = String(value || "");
  else if (field.kind === "companyIntroData") entry.companyIntroData = value || null;
  else if (field.kind === "aliases") entry.companyAliases = Array.isArray(value) ? value : [];
  else if (field.kind === "section") entry.sections = { ...(entry.sections || {}), [field.title]: String(value || "") };
}

function versionFieldLabel(kind) {
  return {
    summary: "摘要",
    companyIntro: "公司介绍",
    companyIntroData: "顶部信息",
    aliases: "别名"
  }[kind] || kind || "字段";
}

function createEntryVersionRecorder({ postgresWikiStore, audit }) {
  const atomicRecord = postgresWikiStore?.recordEntryVersionAndUpdatePointer;

  return async function recordEntryVersionFromState(entryId, { actor = "", reason = "", source = "", state = null } = {}) {
    const repositoryReady = postgresWikiStore?.readEntryById;
    if (!repositoryReady || !atomicRecord || !entryId) return null;
    const entry = state?.entries?.find?.((item) => item.id === entryId) || await postgresWikiStore.readEntryById(entryId);
    if (!entry) return null;
    const result = await atomicRecord.call(postgresWikiStore, { entry, actor, reason, source });
    if (!result?.ok) return result;
    entry.currentVersionId = result.id;
    entry.currentVersionNo = result.versionNo;
    entry.updatedAt = entry.updatedAt || new Date().toISOString();
    await audit.record("entry.version.recorded", {
      actor: actor || "版本控制",
      entryId,
      versionId: result.id,
      versionNo: result.versionNo,
      reason,
      source
    });
    return result;
  };
}

module.exports = { createEntryVersionApiService, resolveManualEntryIdentity };
