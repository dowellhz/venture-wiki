"use strict";

const path = require("node:path");
const { getRuntimeEnvObject } = require("../shared/runtime-config.js");
const { createWeeklyFinancingService } = require("../weekly-financing/weekly-financing-service.js");
const { createWeeklyFinancingEmailSender } = require("../weekly-financing/email-sender.js");

function createWeeklyFinancingRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  rootDir = path.resolve(__dirname, ".."),
  dataDir = path.join(rootDir, "data"),
  postgresWikiStore = null,
  readState = async () => ({}),
  writeState = null,
  openDeepResearchClient = null,
  emailSender = createWeeklyFinancingEmailSender({ env: getRuntimeEnvObject() }),
  pdfRenderer = undefined,
  structuredJsonModelService = null,
  modelTextGenerationService = null,
  weeklyFinancingService: injectedWeeklyFinancingService = null,
  allowLocalStateFallback = true,
  appendAuditEvent = async () => {}
} = {}) {
  const weeklyFinancingService = injectedWeeklyFinancingService || createWeeklyFinancingService({
    rootDir,
    dataDir: path.join(dataDir, "weekly-financing"),
    postgresWikiStore,
    readState,
    writeState,
    allowLocalStateFallback,
    openDeepResearchClient,
    structuredJsonModelService,
    modelTextGenerationService,
    emailSender,
    ...(pdfRenderer ? { pdfRenderer } : {}),
    appendAuditEvent
  });

  async function handle(req, res, url) {
    if (req.method === "GET" && url.pathname === "/api/weekly-financing/status") {
      logApi(req.method, url.pathname);
      await json(res, await weeklyFinancingService.getStatus({ limit: url.searchParams.get("limit") }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/weekly-financing/generate") {
      logApi(req.method, url.pathname);
      const result = await weeklyFinancingService.generateDigest(await readBodyJson(req));
      await json(res, result, result?.accepted ? 202 : 200);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/weekly-financing/research") {
      logApi(req.method, url.pathname);
      await json(res, await weeklyFinancingService.runResearchForDigest(await readBodyJson(req)));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/weekly-financing/send-test") {
      logApi(req.method, url.pathname);
      const body = await readBodyJson(req);
      await json(res, await weeklyFinancingService.sendExistingDigestEmail({ ...body, test: true }));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/weekly-financing/send") {
      logApi(req.method, url.pathname);
      const body = await readBodyJson(req);
      await json(res, await weeklyFinancingService.sendExistingDigestEmail({ ...body, test: false }));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/weekly-financing/subscriptions") {
      logApi(req.method, url.pathname);
      const subscriptions = await weeklyFinancingService.listEmailSubscriptions();
      await json(res, { ok: true, subscriptions, count: subscriptions.filter((item) => item.status === "active").length });
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/weekly-financing/subscribe") {
      logApi(req.method, url.pathname);
      await json(res, await weeklyFinancingService.subscribeEmail(await readBodyJson(req)));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/weekly-financing/unsubscribe") {
      logApi(req.method, url.pathname);
      await json(res, await weeklyFinancingService.unsubscribeEmail(await readBodyJson(req)));
      return true;
    }
    return false;
  }

  return { handle, weeklyFinancingService };
}

module.exports = {
  createWeeklyFinancingRoutes
};
