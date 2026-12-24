"use strict";

const { isDeepStrictEqual } = require("node:util");

async function commitLocalPersonEnrichmentTarget({
  readState,
  writeState,
  person,
  baselinePerson = null,
  syncPersonLinks = () => {},
  syncLinks = false,
  now = () => new Date().toISOString(),
  appendAuditEvent = async () => {},
  actor = "person-enrichment-service",
  operation = "mutation"
} = {}) {
  if (typeof readState !== "function" || typeof writeState !== "function") {
    throw new Error("Person enrichment local targeted state access is unavailable.");
  }
  const personId = String(person?.id || "").trim();
  if (!personId || person?.type !== "人物") throw new Error("Person entry required");
  const latest = await readState();
  const entries = Array.isArray(latest?.entries) ? latest.entries : [];
  const index = entries.findIndex((entry) => entry?.id === personId && entry.type === "人物");
  if (index < 0) {
    throw new Error(`Person enrichment local target ${personId} is unavailable; refusing stale snapshot write.`);
  }
  if (baselinePerson && !isDeepStrictEqual(entries[index], baselinePerson)) {
    throw new Error(`Person enrichment local target ${personId} changed; refusing stale snapshot write.`);
  }
  const next = { ...latest, entries: entries.slice() };
  next.entries[index] = person;
  const changedCompanyIds = syncLinks
    ? synchronizeLatestCompanyLinks(next, person, { syncPersonLinks, now })
    : [];
  await appendAuditEvent("person.enrichment.local_targeted_commit", {
    actor,
    operation,
    personId,
    changedCompanyIds
  });
  await writeState(next);
  return next;
}

function synchronizeLatestCompanyLinks(state, person, { syncPersonLinks, now }) {
  const before = new Map((state.entries || [])
    .filter((entry) => entry?.type === "公司" && entry.id)
    .map((entry) => [entry.id, serializeLinks(entry.peopleLinks)]));
  syncPersonLinks(state, person, { now: now() });
  return (state.entries || [])
    .filter((entry) => (
      entry?.type === "公司"
      && entry.id
      && before.get(entry.id) !== serializeLinks(entry.peopleLinks)
    ))
    .map((entry) => entry.id);
}

function serializeLinks(links) {
  return JSON.stringify(Array.isArray(links) ? links : []);
}

function clonePerson(person) {
  return person ? JSON.parse(JSON.stringify(person)) : null;
}

function cloneSnapshot(state) {
  return state ? JSON.parse(JSON.stringify(state)) : state;
}

module.exports = {
  clonePerson,
  cloneSnapshot,
  commitLocalPersonEnrichmentTarget
};
