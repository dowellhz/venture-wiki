"use strict";

const crypto = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createSearchRequestBudget } = require("./search-request-budget.js");

class HttpAutocompleteProvider {
  constructor({ name, buildRequest, parseResponse, fetchImpl = globalThis.fetch, timeoutMs = 500, createBudget = createSearchRequestBudget } = {}) {
    if (!name || typeof buildRequest !== "function" || typeof parseResponse !== "function") throw new TypeError("autocomplete provider contract is required");
    this.name = name;
    this.buildRequest = buildRequest;
    this.parseResponse = parseResponse;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = boundedInt(timeoutMs, 500, 300, 500);
    this.createBudget = createBudget;
  }

  async suggest({ query, language = "en-US", signal = null } = {}) {
    const budget = this.createBudget({ timeoutMs: this.timeoutMs, parentSignal: signal });
    try {
      const request = this.buildRequest({ query: String(query || "").trim(), language });
      const response = await this.fetchImpl(request.url, { ...(request.options || {}), signal: budget.signal });
      if (!response.ok) return Result.fail(`${this.name} autocomplete HTTP ${response.status}`, { status: response.status });
      const payload = await response.json();
      return Result.ok({ suggestions: normalizeSuggestions(this.parseResponse(payload)) });
    } catch (error) {
      return Result.fail(error?.name === "AbortError" ? `${this.name} autocomplete timed out` : error);
    } finally {
      budget.dispose();
    }
  }
}

function createDefaultAutocompleteProviders({ fetchImpl = globalThis.fetch, timeoutMs = 500, userAgent = "Mozilla/5.0 Chrome/140 Safari/537.36" } = {}) {
  return [
    new HttpAutocompleteProvider({ name: "bing", fetchImpl, timeoutMs, buildRequest: ({ query }) => {
      const url = new URL("https://www.bing.com/AS/Suggestions");
      url.search = new URLSearchParams({ qry: query, csr: "1", cvid: crypto.randomBytes(16).toString("hex").toUpperCase() });
      return { url: url.toString() };
    }, parseResponse: (data) => (data?.s || []).map((item) => String(item?.q || "").replace(/[\uE000\uE001]/g, "")) }),
    new HttpAutocompleteProvider({ name: "brave", fetchImpl, timeoutMs, buildRequest: ({ query }) => ({
      url: `https://search.brave.com/api/suggest?${new URLSearchParams({ q: query })}`,
      options: { headers: { Cookie: "country=all" } }
    }), parseResponse: (data) => Array.isArray(data?.[1]) ? data[1] : [] }),
    new HttpAutocompleteProvider({ name: "startpage", fetchImpl, timeoutMs, buildRequest: ({ query, language }) => ({
      url: `https://www.startpage.com/suggestions?${new URLSearchParams({ q: query, format: "opensearch", segment: "startpage.defaultffx", lui: startpageLanguage(language) })}`,
      options: { headers: { "User-Agent": userAgent } }
    }), parseResponse: (data) => Array.isArray(data?.[1]) ? data[1] : [] })
  ];
}

function normalizeSuggestions(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").replace(/\s+/g, " ").trim()).filter(Boolean))).slice(0, 10);
}

function startpageLanguage(value) {
  const language = String(value || "en").split("-")[0].toLowerCase();
  return ({ de: "deutsch", es: "espanol", fr: "francais", nl: "nederlands", pl: "polski", pt: "portugues", sv: "svenska" })[language] || "english";
}

function boundedInt(value, fallback, min, max) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

module.exports = { HttpAutocompleteProvider, createDefaultAutocompleteProviders, normalizeSuggestions, startpageLanguage };
