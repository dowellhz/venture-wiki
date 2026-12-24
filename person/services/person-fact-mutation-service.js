"use strict";

const { Result } = require("../../shared/result.js");

function createPersonFactMutationService({
  stateAdapter,
  factModel,
  audit,
  now = () => new Date().toISOString(),
  id
} = {}) {
  const responseState = (fallback = null) => stateAdapter.readResponseState(fallback);

  async function listEnrichmentJobs(entryId) {
    const state = await stateAdapter.readPersonState("person.enrichment.jobs", { entryId });
    const entry = findEntry(state, entryId);
    if (!entry || entry.type !== "人物") return Result.fail("Person entry not found", { jobs: [] });
    return {
      ok: true,
      entryId: entry.id,
      jobs: Array.isArray(entry.personEnrichmentJobs) ? entry.personEnrichmentJobs : [],
      pendingFacts: (entry.personFacts || []).filter((fact) => fact.status === "pending")
    };
  }

  async function addFact(payload = {}) {
    const mutation = await stateAdapter.readPersonMutation(payload.entryId || payload.personId);
    if (!mutation.entry) return Result.fail("Person entry not found", { state: await responseState(mutation.state) });
    const fact = factModel.buildFact({
      personId: mutation.entry.id,
      factType: payload.factType,
      status: payload.status || "pending",
      confidence: payload.confidence || 0.7,
      value: payload.value || {},
      evidenceIds: payload.evidenceIds || []
    });
    mutation.entry.personFacts = factModel.mergeFacts(mutation.entry.personFacts || [], [fact]);
    mutation.entry.updatedAt = now();
    await commitMutation(mutation, payload, "新增人物候选事实", "person.fact.add_committed");
    await audit.record("person.fact.add", { actor: payload.actor || "当前用户", entryId: mutation.entry.id, factType: fact.factType });
    return { ok: true, entryId: mutation.entry.id, fact, state: await responseState(mutation.state) };
  }

  async function updateFact(payload = {}) {
    const mutation = await stateAdapter.readPersonMutation(payload.entryId || payload.personId);
    if (!mutation.entry) return Result.fail("Person entry not found", { state: await responseState(mutation.state) });
    const factId = String(payload.factId || "").trim();
    let found = false;
    mutation.entry.personFacts = (mutation.entry.personFacts || []).map((fact) => {
      if (fact.id !== factId) return fact;
      found = true;
      return factModel.normalizeFact({
        ...fact,
        ...(payload.patch || {}),
        value: payload.patch?.value || fact.value,
        normalizedValue: payload.patch?.normalizedValue || undefined,
        updatedAt: now()
      });
    });
    if (!found) return Result.fail("Fact not found", { state: await responseState(mutation.state) });
    mutation.entry.sections = factModel.buildSectionsFromFacts(mutation.entry);
    mutation.entry.personProfile = factModel.updateProfileFromFacts(mutation.entry);
    finalizePersonProfileText(mutation.entry);
    mutation.entry.updatedAt = now();
    await commitMutation(mutation, payload, "更新人物候选事实", "person.fact.update_committed");
    await audit.record("person.fact.update", { actor: payload.actor || "当前用户", entryId: mutation.entry.id, factId });
    return { ok: true, entryId: mutation.entry.id, state: await responseState(mutation.state) };
  }

  async function decideFact(payload = {}, status) {
    const mutation = await stateAdapter.readPersonMutation(payload.entryId || payload.personId);
    if (!mutation.entry) return Result.fail("Person entry not found", { state: await responseState(mutation.state) });
    const factId = String(payload.factId || "").trim();
    if (!(mutation.entry.personFacts || []).some((fact) => fact.id === factId)) {
      return Result.fail("Fact not found", { state: await responseState(mutation.state) });
    }
    mutation.entry = factModel.applyFactDecision(mutation.entry, factId, { status, reason: payload.reason || "" });
    mutation.state.entries[mutation.index] = mutation.entry;
    await commitMutation(
      mutation,
      payload,
      status === "accepted" ? "接受人物候选事实" : "拒绝人物候选事实",
      status === "accepted" ? "person.fact.accept_committed" : "person.fact.reject_committed",
      "person_fact_review"
    );
    await audit.record(status === "accepted" ? "person.fact.accept" : "person.fact.reject", {
      actor: payload.actor || "当前用户",
      entryId: mutation.entry.id,
      factId
    });
    return { ok: true, entryId: mutation.entry.id, state: await responseState(mutation.state) };
  }

  async function mergeFacts(payload = {}) {
    const mutation = await stateAdapter.readPersonMutation(payload.entryId || payload.personId);
    if (!mutation.entry) return Result.fail("Person entry not found", { state: await responseState(mutation.state) });
    const factIds = new Set(Array.isArray(payload.factIds) ? payload.factIds : []);
    const selected = (mutation.entry.personFacts || []).filter((fact) => factIds.has(fact.id));
    if (selected.length < 2) return Result.fail("At least two facts required", { state: await responseState(mutation.state) });
    const merged = factModel.normalizeFact({
      ...selected[0],
      id: id("fact", [mutation.entry.id, "merged", Array.from(factIds).join("|")]),
      value: payload.value || selected[0].value,
      normalizedValue: payload.normalizedValue || selected[0].normalizedValue,
      evidenceIds: Array.from(new Set(selected.flatMap((fact) => fact.evidenceIds || []))),
      status: payload.status || "pending",
      updatedAt: now()
    });
    mutation.entry.personFacts = [
      ...(mutation.entry.personFacts || []).filter((fact) => !factIds.has(fact.id)),
      merged
    ];
    mutation.entry.updatedAt = now();
    await commitMutation(mutation, payload, "合并人物候选事实", "person.fact.merge_committed");
    await audit.record("person.fact.merge", { actor: payload.actor || "当前用户", entryId: mutation.entry.id, factIds: Array.from(factIds) });
    return { ok: true, entryId: mutation.entry.id, fact: merged, state: await responseState(mutation.state) };
  }

  async function addEvidence(payload = {}) {
    const mutation = await stateAdapter.readPersonMutation(payload.entryId || payload.personId);
    if (!mutation.entry) return Result.fail("Person entry not found", { state: await responseState(mutation.state) });
    const evidence = factModel.normalizeEvidence({
      ...(payload.evidence || payload),
      id: payload.evidence?.id || payload.id || id("evidence", [mutation.entry.id, payload.url, payload.title, payload.excerpt]),
      collectedAt: payload.collectedAt || now()
    });
    mutation.entry.evidence = factModel.mergeEvidence(mutation.entry.evidence || [], [evidence]);
    mutation.entry.updatedAt = now();
    await commitMutation(mutation, payload, "新增人物证据", "person.evidence.add_committed");
    await audit.record("person.evidence.add", { actor: payload.actor || "当前用户", entryId: mutation.entry.id, sourceType: evidence.sourceType });
    return { ok: true, entryId: mutation.entry.id, evidence, state: await responseState(mutation.state) };
  }

  async function listEvidence(entryId) {
    const state = await stateAdapter.readPersonState("person.evidence.list", { entryId });
    const entry = findEntry(state, entryId);
    if (!entry || entry.type !== "人物") return Result.fail("Person entry not found", { evidence: [] });
    return { ok: true, entryId: entry.id, evidence: Array.isArray(entry.evidence) ? entry.evidence : [] };
  }

  return {
    listEnrichmentJobs,
    addFact,
    updateFact,
    acceptFact: (payload) => decideFact(payload, "accepted"),
    rejectFact: (payload) => decideFact(payload, "rejected"),
    mergeFacts,
    addEvidence,
    listEvidence
  };

  function commitMutation(mutation, payload, reason, auditType, source = "person_fact_mutation") {
    return stateAdapter.writePersonMutation(mutation, {
      actor: payload.actor || "当前用户",
      reason,
      source,
      auditType
    });
  }
}

function finalizePersonProfileText(entry = {}) {
  entry.personProfile = {
    ...(entry.personProfile || {}),
    profileText: entry.personProfile?.profileText || entry.sections?.人物简介 || entry.summary || ""
  };
  entry.companyIntro = "";
}

function findEntry(state = {}, entryId = "") {
  return (state.entries || []).find((entry) => entry?.id === entryId);
}

module.exports = { createPersonFactMutationService };
