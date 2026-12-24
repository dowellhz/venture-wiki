export function createResearchGraphApiClient({ fetchImpl = fetch, getNow = () => Date.now() } = {}) {
  async function requestJson(url, options = {}) {
    const response = await fetchImpl(url, options);
    const payload = await response.json();
    if (!response.ok || !payload?.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    return payload;
  }

  return {
    async loadGraph(url) {
      return requestJson(url, { headers: { "accept": "application/json" } });
    },

    async loadCandidates(url, options = {}) {
      return requestJson(options.noCache ? withCacheBuster(url, getNow) : url, {
        headers: { "accept": "application/json" },
        cache: options.noCache ? "no-store" : "default"
      });
    },

    async mutateCandidate(url, candidate) {
      return requestJson(url, {
        method: "POST",
        headers: { "content-type": "application/json", "accept": "application/json" },
        body: JSON.stringify({ candidate })
      });
    }
  };
}

export function withCacheBuster(url, getNow = () => Date.now()) {
  try {
    const parsed = new URL(url, window.location.href);
    parsed.searchParams.set("_", String(getNow()));
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    const separator = String(url || "").includes("?") ? "&" : "?";
    return `${url}${separator}_=${getNow()}`;
  }
}
