"use strict";
const { createLogger } = require("../shared/logger.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const { buildAiEnhancedCompany } = require("./profile-rebuild-ai.js");
const { profileStats } = require("./profile-rebuild-merge.js");
const logger = createLogger({ name: "us-company-profile-complex" });
const DEFAULT_COMPLEX_PROFILE_TIMEOUT_MS = 10 * 60 * 1000;

function createUsCompanyComplexProfileService({
  appendAuditEvent = async () => {},
  aiProfileService = null,
  buildEnhancedCompany = buildAiEnhancedCompany,
  calculateProfileStats = profileStats,
  getConfigValue = () => undefined,
  readModelConfig = () => ({}),
  scheduleTimeout = setTimeout,
  cancelTimeout = clearTimeout
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function enhanceCandidateProfile(candidate = {}, {
    sources = [],
    versions = [],
    context = {}
  } = {}) {
    context.signal?.throwIfAborted();
    if (getConfigValue("US_COMPANY_COMPLEX_PROFILE_ENABLED") === "0") {
      throw new Error("US complex profile generation is disabled");
    }
    const companyId = candidate.id || candidate.usCompanyId || "";
    const companyName = candidate.title || candidate.nameEn || candidate.companyName || "";
    const timeoutMs = readPositiveInt(getConfigValue("US_COMPANY_COMPLEX_PROFILE_TIMEOUT_MS"), DEFAULT_COMPLEX_PROFILE_TIMEOUT_MS);
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = scheduleTimeout(() => controller.abort(new Error(`US complex profile timeout after ${timeoutMs}ms`)), timeoutMs);
    const signal = buildProfileSignal(context.signal, controller.signal);
    logUsCompanyProfileComplex(`start id=${companyId} name=${companyName} timeoutMs=${timeoutMs}`);
    try {
      const before = calculateProfileStats(candidate);
      const enhanced = await buildEnhancedCompany(candidate, sources, versions, {
        ai: true, aiProfileService,
        context: { ...context, signal }
      });
      if (!context.retainGeneratedOnAbort) signal.throwIfAborted();
      cancelTimeout(timeout);
      logUsCompanyProfileComplex(`finish id=${companyId} name=${companyName} elapsedMs=${Date.now() - startedAt}`);
      await audit.record("us_company.profile_complex.generated", {
        actor: "US company profile",
        companyId,
        companyName,
        before,
        after: calculateProfileStats(enhanced)
      }).catch(() => {});
      return enhanced;
    } catch (error) {
      cancelTimeout(timeout);
      logUsCompanyProfileComplex(`failed id=${companyId} name=${companyName} elapsedMs=${Date.now() - startedAt} error=${error?.message || String(error)}`);
      await audit.record("us_company.profile_complex.failed", {
        actor: "US company profile",
        companyId,
        companyName,
        reason: error?.message || String(error)
      }).catch(() => {});
      throw error;
    }
  }

  return {
    enhanceCandidateProfile,
    getRevision: () => {
      const model = readModelConfig();
      return JSON.stringify({ provider: model.providerId, endpoint: model.baseUrl, model: model.model });
    }
  };
}

function buildProfileSignal(parentSignal, timeoutSignal) {
  if (parentSignal && typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return AbortSignal.any([parentSignal, timeoutSignal]);
  }
  return parentSignal || timeoutSignal;
}

function readPositiveInt(value, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function logUsCompanyProfileComplex(message) {
  logger.info(message);
}

module.exports = {
  createUsCompanyComplexProfileService,
  _test: {
    DEFAULT_COMPLEX_PROFILE_TIMEOUT_MS,
    buildProfileSignal,
    readPositiveInt
  }
};
