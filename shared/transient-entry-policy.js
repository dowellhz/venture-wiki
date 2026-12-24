"use strict";

const SMOKE_FIXTURE_TAG = "smoke-fixture";
const SMOKE_FIXTURE_ID_PREFIX = "entry_smoke_";
const SMOKE_FIXTURE_PATCH_KEYS = Object.freeze(new Set([
  "title",
  "type",
  "companyAliases",
  "summary",
  "companyIntro",
  "personProfile",
  "sections",
  "tags"
]));

function isSmokeFixtureEntry(entry = {}) {
  const id = String(entry?.id || "").trim();
  const tags = Array.isArray(entry?.tags) ? entry.tags : [];
  return id.startsWith(SMOKE_FIXTURE_ID_PREFIX)
    && tags.some((tag) => String(tag || "").trim() === SMOKE_FIXTURE_TAG);
}

function isSmokeFixtureEvent(event = {}) {
  return isSmokeFixtureEntry(event.entry || {});
}

function isValidSmokeFixtureCreation(entry = {}) {
  return isSmokeFixtureEntry(entry)
    && entry.type === "公司"
    && entry.status === "已发布"
    && String(entry.title || "").startsWith("Smoke Fixture ")
    && (!Array.isArray(entry.sourceIds) || entry.sourceIds.length === 0);
}

function isValidSmokeFixtureUpdate(entry = {}, patch = {}) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return false;
  const patchKeys = Object.keys(patch);
  if (!patchKeys.length || patchKeys.some((key) => !SMOKE_FIXTURE_PATCH_KEYS.has(key))) return false;
  return isValidSmokeFixtureCreation({ ...entry, ...patch });
}

module.exports = {
  SMOKE_FIXTURE_ID_PREFIX,
  SMOKE_FIXTURE_TAG,
  isSmokeFixtureEntry,
  isSmokeFixtureEvent,
  isValidSmokeFixtureCreation,
  isValidSmokeFixtureUpdate
};
