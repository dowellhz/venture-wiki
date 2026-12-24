"use strict";

const { Result } = require("../shared/result.js");
const {
  buildWeeklyFinancingBriefDraft,
  buildWeeklyFinancingBriefEntry,
  linkWeeklyReportCompanies
} = require("./weekly-financing-brief-publish-service.js");
const { digestPaths } = require("./weekly-financing-service-utils.js");

function createWeeklyFinancingBriefPublicationService({
  store,
  storage,
  rootDir,
  durableDeliveryEnabled = () => false,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof store?.commitWeeklyFinancingBriefPublication !== "function") {
    throw new TypeError("weekly financing publication store required");
  }
  if (!storage?.readJson || !storage?.readText || !storage?.writeJson) {
    throw new TypeError("weekly financing publication storage required");
  }
  if (!String(rootDir || "").trim()) throw new TypeError("rootDir required");

  async function publish({ id, from, to, title, outputDir } = {}) {
    const entryId = String(id || "").trim();
    const targetDir = String(outputDir || "").trim();
    if (!entryId || !from || !to || !targetDir) return Result.fail("weekly financing publication input required");
    const paths = digestPaths(targetDir, storage);
    const [report, digest, researchResult] = await Promise.all([
      storage.readText(paths.researchReport, ""),
      storage.readJson(paths.digest, {}),
      storage.readJson(paths.researchResult, {})
    ]);
    if (!String(report || "").trim()) {
      return Result.fail("Weekly financing research report missing", { outputDir: targetDir, retained: true });
    }
    if (researchResult?.ok === false) {
      return Result.fail(researchResult.error || researchResult.quality?.reason || "Weekly financing research quality failed", {
        outputDir: targetDir,
        retained: true
      });
    }
    const publishedAt = now();
    const linkedReport = await linkWeeklyReportCompanies(report.trim(), digest, store);
    const entry = buildWeeklyFinancingBriefEntry({
      id: entryId,
      from,
      to,
      report,
      digest,
      result: researchResult,
      args: { title },
      now: publishedAt,
      repoRoot: rootDir,
      digestDir: targetDir,
      linkedReport
    });
    const draft = buildWeeklyFinancingBriefDraft(entry);
    const committed = await store.commitWeeklyFinancingBriefPublication({
      draft,
      entry,
      publicationEvent: {
        actor: "融资周报自动发布",
        autoApproved: true,
        occurredAt: publishedAt
      }
    });
    if (!committed?.ok) {
      return Result.fail(committed?.error || "Failed to publish weekly financing brief", {
        draftRetained: Boolean(committed?.draftRetained),
        draftId: committed?.draftId || draft.id,
        outputDir: targetDir,
        retained: true
      });
    }
    const durable = Boolean(typeof durableDeliveryEnabled === "function"
      ? durableDeliveryEnabled()
      : durableDeliveryEnabled);
    const nextDigest = {
      ...digest,
      publication: {
        status: "published",
        entryId: entry.id,
        entryRevision: Number(committed.entryRevision || committed.revision || 0),
        publishedAt
      },
      ...(durable ? {
        email: {
          ...(digest.email || {}),
          status: "queued",
          queuedAt: publishedAt,
          error: ""
        }
      } : {})
    };
    await storage.writeJson(paths.digest, nextDigest);
    return Result.ok({ entry, entryId: entry.id, entryRevision: nextDigest.publication.entryRevision, digest: nextDigest });
  }

  return Object.freeze({ publish });
}

module.exports = { createWeeklyFinancingBriefPublicationService };
