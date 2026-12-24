"use strict";

const { renderWeeklyDigestHtml, renderWeeklyDigestMarkdown } = require("./weekly-financing-email-renderer.js");
const {
  isolateWeeklyFinancingDigest
} = require("./weekly-financing-entity-isolation-service.js");

async function applyResearchEntityIsolation({
  digest,
  selectedEvents,
  researchResult,
  storage,
  paths,
  emailDeliveryService,
  emailAssets
} = {}) {
  const isolation = researchResult?.ok
    ? isolateWeeklyFinancingDigest(digest, selectedEvents, researchResult.isolatedEntities)
    : { changed: false };
  if (!isolation.changed) {
    return {
      digest,
      selectedEvents,
      emailMarkdown: renderWeeklyDigestMarkdown(digest),
      emailHtml: renderWeeklyDigestHtml(digest),
      emailAssets
    };
  }
  const emailMarkdown = renderWeeklyDigestMarkdown(isolation.digest);
  const emailHtml = renderWeeklyDigestHtml(isolation.digest);
  await storage.writeJson(paths.events, isolation.events);
  await storage.writeJson(paths.investmentThemes, isolation.digest.investmentThemes);
  await storage.writeText(paths.emailMarkdown, emailMarkdown);
  await storage.writeText(paths.emailHtml, emailHtml);
  const refreshedEmailAssets = await emailDeliveryService.writeDigestEmailAssets({
    digest: isolation.digest,
    markdown: emailMarkdown,
    paths
  });
  return {
    digest: isolation.digest,
    selectedEvents: isolation.events,
    emailMarkdown,
    emailHtml,
    emailAssets: refreshedEmailAssets
  };
}

module.exports = { applyResearchEntityIsolation };
