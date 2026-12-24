"use strict";

const {
  getWeeklyFinancingVariant,
  normalizeWeeklyFinancingVariant
} = require("./weekly-financing-variant-registry.js");

const DIGEST_REGION = Object.freeze({ CN: "CN", OVERSEAS: "OVERSEAS" });

function normalizeDigestRegion(value = "") {
  const region = String(value || "").trim().toUpperCase();
  if (region === "CN" || region === "CHINA") return DIGEST_REGION.CN;
  if (region === "OVERSEAS" || region === "US" || region === "USA") return DIGEST_REGION.OVERSEAS;
  return "";
}

function isDigestRegion(value = "") {
  const region = normalizeDigestRegion(value);
  return region === DIGEST_REGION.CN || region === DIGEST_REGION.OVERSEAS;
}

function isOverseasDigestRegion(value = "") {
  return normalizeDigestRegion(value) === DIGEST_REGION.OVERSEAS;
}

function normalizeReportVariant(value = "compare") {
  return normalizeWeeklyFinancingVariant(value);
}

function normalizeReportRegion(value = "all") {
  const region = String(value || "all").trim().toLowerCase();
  if (region === "overseas" || region === "us" || region === "usa") return "overseas";
  if (region === "cn" || region === "china") return "cn";
  return "all";
}

function normalizeWeeklyEventRegion(event = {}) {
  if (!event || typeof event !== "object") return null;
  const region = normalizeDigestRegion(event.region);
  if (!region || region === event.region) return event;
  return { ...event, region };
}

function normalizeWeeklyDigestRegion(digest = {}) {
  if (!digest || typeof digest !== "object") return {};
  const { usEvents, usTopAmountEvents, usEarlyStageEvents, ...canonical } = digest;
  const normalizeEvents = (value) => (Array.isArray(value) ? value.map(normalizeWeeklyEventRegion).filter(Boolean) : []);
  const trendSnapshot = canonical.trendSnapshot && typeof canonical.trendSnapshot === "object"
    ? normalizeTrendSnapshot(canonical.trendSnapshot)
    : canonical.trendSnapshot;
  return {
    ...canonical,
    variant: normalizeReportVariant(canonical.variant || canonical.region),
    region: normalizeReportRegion(canonical.region),
    overseasEvents: normalizeEvents(canonical.overseasEvents ?? usEvents),
    overseasTopAmountEvents: normalizeEvents(canonical.overseasTopAmountEvents ?? usTopAmountEvents),
    overseasEarlyStageEvents: normalizeEvents(canonical.overseasEarlyStageEvents ?? usEarlyStageEvents),
    trendSnapshot
  };
}

function normalizeTrendSnapshot(snapshot = {}) {
  const { usEvents, ...canonical } = snapshot;
  return {
    ...canonical,
    variant: normalizeReportVariant(canonical.variant || canonical.region),
    region: normalizeReportRegion(canonical.region),
    overseasEvents: Number(canonical.overseasEvents ?? usEvents ?? 0)
  };
}

function regionForVariant(value = "compare") {
  return getWeeklyFinancingVariant(value).region;
}

module.exports = {
  DIGEST_REGION,
  isDigestRegion,
  isOverseasDigestRegion,
  normalizeDigestRegion,
  normalizeReportRegion,
  normalizeReportVariant,
  normalizeWeeklyEventRegion,
  normalizeWeeklyDigestRegion,
  regionForVariant
};
