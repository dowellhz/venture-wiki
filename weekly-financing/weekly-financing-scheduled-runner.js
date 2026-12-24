"use strict";

const path = require("node:path");
const { buildWeeklyFinancingEntryTitle } = require("./weekly-financing-digest-signals.js");
const { listScheduledWeeklyFinancingVariants } = require("./weekly-financing-variant-registry.js");
const { digestPaths } = require("./weekly-financing-service-utils.js");

function createWeeklyFinancingScheduledRunner({
  rootDir,
  storage,
  weeklyFinancingService,
  publicationService,
  durableDeliveryEnabled = () => false,
  variants = listScheduledWeeklyFinancingVariants,
  logger = null
} = {}) {
  if (!String(rootDir || "").trim()) throw new TypeError("rootDir required");
  if (!storage?.readJson) throw new TypeError("weekly financing schedule storage required");
  if (typeof weeklyFinancingService?.runResearchForDigest !== "function"
    || typeof weeklyFinancingService?.sendExistingDigestEmail !== "function") {
    throw new TypeError("weekly financing service required");
  }
  if (typeof publicationService?.publish !== "function") throw new TypeError("weekly publication service required");

  async function run(job, context = {}) {
    const completed = [];
    const failures = [];
    for (const variant of variants()) {
      assertNotAborted(context.signal);
      try {
        completed.push(await runVariant(job, variant, context));
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        failures.push(`${variant}: ${error.message || String(error)}`);
        logger?.error?.(`weekly variant failed variant=${variant}: ${error.message || String(error)}`);
      }
    }
    if (failures.length) throw new Error(`Weekly variants failed: ${failures.join("; ")}`);
    return { variants: completed.map((item) => item.variant), results: completed };
  }

  async function runVariant(job, variant, context) {
    const outputDir = path.join(rootDir, "data", "weekly-financing", `${variant}_${job.from}_${job.to}`);
    const entryId = `weekly_${variant}_financing_brief_${job.from}_${job.to}`;
    let digest = await readDigest(outputDir);
    if (isCompleted(digest)) {
      logger?.info?.(`weekly variant already completed variant=${variant} outputDir=${outputDir}`);
      return { variant, entryId, outputDir, skipped: true };
    }
    if (!isResearchComplete(digest)) {
      report(context, "weekly-financing-generate", variant, "正在生成并研究周融资报告。");
      const generated = await weeklyFinancingService.runResearchForDigest({
        from: job.from,
        to: job.to,
        variant,
        runResearch: true,
        researchRunKey: `${job.key}:${variant}`,
        minCompanies: 10,
        outputDir,
        context
      });
      assertNotAborted(context.signal);
      if (generated?.ok === false) throw retainedError(generated.error || "Weekly financing generation failed");
      digest = await readDigest(outputDir);
      await checkpoint(context, variant, "generated", { outputDir, digestId: generated.digestId || digest?.id || "" });
    }
    assertNotAborted(context.signal);
    if (digest?.publication?.status !== "published") {
      report(context, "weekly-financing-publish", variant, "正在原子发布周融资报告。");
      const published = await publicationService.publish({
        id: entryId,
        from: job.from,
        to: job.to,
        title: buildWeeklyFinancingEntryTitle(variant, job),
        outputDir
      });
      assertNotAborted(context.signal);
      if (published?.ok === false) throw retainedError(published.error || "Weekly financing publication failed");
      digest = published.digest || await readDigest(outputDir);
      await checkpoint(context, variant, "published", { outputDir, entryId, entryRevision: published.entryRevision || 0 });
    }
    assertNotAborted(context.signal);
    if (!isDurableDelivery() && digest?.email?.status !== "sent") {
      report(context, "weekly-financing-deliver", variant, "正在发送周融资报告。");
      const delivered = await weeklyFinancingService.sendExistingDigestEmail({ outputDir, entryId, test: false });
      assertNotAborted(context.signal);
      if (delivered?.ok === false) throw retainedError(delivered.error || "Weekly financing delivery failed");
      digest = await readDigest(outputDir);
      await checkpoint(context, variant, "delivered", { outputDir, entryId });
    }
    if (!isCompleted(digest)) throw retainedError("Weekly financing report did not reach completed state");
    return { variant, entryId, outputDir, skipped: false };
  }

  function readDigest(outputDir) {
    return storage.readJson(digestPaths(outputDir, storage).digest, null);
  }

  function isDurableDelivery() {
    return Boolean(typeof durableDeliveryEnabled === "function"
      ? durableDeliveryEnabled()
      : durableDeliveryEnabled);
  }

  function isCompleted(digest) {
    const delivered = digest?.email?.status === "sent"
      || (isDurableDelivery() && digest?.email?.status === "queued" && digest?.publication?.status === "published");
    return isResearchComplete(digest) && delivered;
  }

  return Object.freeze({ run });
}

function isResearchComplete(digest) {
  return String(digest?.research?.status || "").startsWith("completed");
}

function report(context, stage, variant, message) {
  context.reportProgress?.({ stage, status: "running", message, variant });
}

async function checkpoint(context, variant, status, details) {
  await context.checkpoint?.({
    weeklyFinancingSchedule: { variant, status, ...details, updatedAt: new Date().toISOString() }
  });
}

function retainedError(message) {
  const error = new Error(message);
  error.retained = true;
  return error;
}

function assertNotAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error(signal.reason?.message || signal.reason || "Weekly financing schedule aborted");
  error.name = "AbortError";
  throw error;
}

module.exports = { createWeeklyFinancingScheduledRunner };
