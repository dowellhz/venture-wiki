"use strict";

const { Result } = require("../shared/result.js");
const { fuseRankedLists } = require("../shared/reciprocal-rank-fusion.js");
const { buildContentConnectionMaterial } = require("./content-connection-entry-material.js");
const { entryDisplayType } = require("./relation-entry-type.js");

function createContentConnectionCandidateService({
  repository,
  postgresWikiStore,
  maxCandidates = 10
} = {}) {
  async function recall(ownerEntry, options = {}) {
    const ownerEntryId = String(ownerEntry?.id || "").trim();
    if (!ownerEntryId) return Result.fail("content connection owner entry is required");
    const channelLimit = Math.max(1, Math.min(Number(options.channelLimit || 30), 100));
    const settled = await Promise.allSettled([
      readRanking("relation_overlap", repository?.readRelationOverlapCandidates, ownerEntryId, channelLimit),
      readRanking("vector", repository?.readVectorCandidates, ownerEntryId, channelLimit),
      readRanking("temporal", repository?.readTemporalCandidates, ownerEntryId, channelLimit),
      readRanking("company_context", repository?.readCompanyContextCandidates, ownerEntryId, channelLimit),
      readVectorReadiness(repository?.hasEntryVectorIndex, ownerEntryId)
    ]);
    const rankingSettled = settled.slice(0, 4);
    const rankings = rankingSettled
      .filter((item) => item.status === "fulfilled")
      .map((item) => item.value);
    const channelErrors = rankingSettled
      .filter((item) => item.status === "rejected")
      .map((item) => String(item.reason?.message || item.reason || "candidate channel failed"));
    const vectorReady = settled[4].status === "fulfilled" && settled[4].value === true;
    if (settled[4].status === "rejected") {
      channelErrors.push(String(
        settled[4].reason?.message || settled[4].reason || "vector readiness check failed"
      ));
    }
    const fused = fuseRankedLists(rankings, {
      keyOf: (item) => item.id,
      sourcePriority: ["relation_overlap", "company_context", "vector", "temporal"]
    }).slice(0, Math.max(1, Math.min(Number(options.limit || maxCandidates), 20)));
    const hydrated = [];
    for (const candidate of fused) {
      const entry = await postgresWikiStore?.readEntryById?.(candidate.id);
      if (!entry || entry.id === ownerEntryId || !isConnectionTarget(entry, ownerEntry)) continue;
      hydrated.push({
        ...candidate,
        updatedAt: String(entry.updatedAt || candidate.updatedAt || ""),
        contentHash: String(entry.contentHash || candidate.contentHash || ""),
        material: buildContentConnectionMaterial(entry, {
          maxChars: 5_000,
          sectionMaxChars: 2_500
        })
      });
    }
    return Result.ok({
      ownerEntryId,
      candidates: hydrated,
      channels: Object.fromEntries(rankings.map((ranking) => [ranking.method, ranking.items.length])),
      channelErrors,
      vectorReady
    });
  }

  return { recall };
}

async function readVectorReadiness(reader, ownerEntryId) {
  if (typeof reader !== "function") return false;
  return reader({ ownerEntryId });
}

async function readRanking(method, reader, ownerEntryId, limit) {
  if (typeof reader !== "function") return { method, items: [] };
  const items = await reader({ ownerEntryId, limit });
  return { method, items: Array.isArray(items) ? items : [] };
}

function isConnectableEntry(entry = {}) {
  const type = String(entry.type || "").trim();
  if (type === "速递") return true;
  return type === "行业" && String(entry.renderMode || "").trim() === "markdown";
}

function isConnectionTarget(entry = {}, ownerEntry = {}) {
  if (isConnectableEntry(entry)) return true;
  return entryDisplayType(ownerEntry) === "report"
    && String(entry.type || "").trim() === "公司";
}

module.exports = {
  createContentConnectionCandidateService,
  isConnectableEntry,
  isConnectionTarget
};
