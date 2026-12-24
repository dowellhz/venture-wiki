"use strict";

const { Result } = require("../shared/result.js");
const { buildSearchCacheKey } = require("./search-result-cache.js");

class AutocompleteService {
  constructor({ providers = [], defaultProviders = "", cache = null, minQueryLength = 2, maxSuggestions = 10 } = {}) {
    this.providers = new Map(providers.filter((provider) => provider?.name && provider?.suggest).map((provider) => [provider.name, provider]));
    this.cache = cache;
    this.defaultProviders = defaultProviders;
    this.minQueryLength = positiveInt(minQueryLength, 2);
    this.maxSuggestions = positiveInt(maxSuggestions, 10);
  }

  async suggest({ query, language = "en-US", providers = "", signal = null } = {}) {
    const normalizedQuery = String(query || "").trim();
    if (normalizedQuery.length < this.minQueryLength) return Result.ok({ query: normalizedQuery, suggestions: [], providers: [], unresponsive_providers: [] });
    const selected = selectProviders(this.providers, providers || this.defaultProviders);
    const key = buildSearchCacheKey({ query: normalizedQuery, language, engines: selected.map((provider) => provider.name).join(","), categories: "autocomplete" });
    const cached = this.cache?.get?.(key);
    if (cached) return cached;
    const settled = await Promise.all(selected.map(async (provider) => ({ provider, result: await provider.suggest({ query: normalizedQuery, language, signal }) })));
    const suggestions = [];
    const failures = [];
    for (const { provider, result } of settled) {
      if (result.ok) suggestions.push(...(result.suggestions || []));
      else failures.push([provider.name, result.error || "autocomplete failed"]);
    }
    const response = Result.ok({
      query: normalizedQuery,
      suggestions: deduplicate(suggestions).slice(0, this.maxSuggestions),
      providers: selected.map((provider) => provider.name),
      unresponsive_providers: failures
    });
    if (response.suggestions.length || !failures.length) this.cache?.set?.(key, response, { empty: !response.suggestions.length });
    return response;
  }

  status() {
    return { availableProviders: Array.from(this.providers.keys()), defaultProviders: selectProviders(this.providers, this.defaultProviders).map((provider) => provider.name), minQueryLength: this.minQueryLength, maxSuggestions: this.maxSuggestions, cache: this.cache?.status?.() || null };
  }
}

function selectProviders(providers, requested) {
  const names = String(requested || "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
  return (names.length ? names : Array.from(providers.keys())).map((name) => providers.get(name)).filter(Boolean);
}

function deduplicate(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = String(value).toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createAutocompleteService(options = {}) {
  return new AutocompleteService(options);
}

module.exports = { AutocompleteService, createAutocompleteService, deduplicate, selectProviders };
