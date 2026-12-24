"use strict";

function createMeetingPrepKnowledgeSource({ readers = {}, logger = null } = {}) {
  if (typeof readers.company !== "function") {
    throw new Error("meeting-prep readers.company is required");
  }

  async function load(request = {}) {
    const company = await readers.company(request);
    if (!company) return { company: null, loadFailures: [] };
    const domains = ["leadership", "industry", "papers", "recentDevelopments"];
    const settled = await Promise.all(domains.map((domain) => readOptional(domain, company, request)));
    const knowledge = { company, loadFailures: [] };
    for (const outcome of settled) {
      if (outcome.ok) knowledge[outcome.domain] = outcome.value;
      else {
        knowledge.loadFailures.push({ domain: outcome.domain, reason: outcome.error });
        logger?.warn?.("meeting-prep internal knowledge degraded", outcome);
      }
    }
    return knowledge;
  }

  async function readOptional(domain, company, request) {
    if (typeof readers[domain] !== "function") {
      return { ok: true, domain, value: domain === "industry" ? null : [] };
    }
    try {
      return { ok: true, domain, value: await readers[domain]({ company, request }) };
    } catch (error) {
      return { ok: false, domain, error: error.message || String(error) };
    }
  }

  return { load };
}

module.exports = { createMeetingPrepKnowledgeSource };
