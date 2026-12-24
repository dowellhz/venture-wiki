(function initWikiApiClient(global) {
  const httpErrorMessage = typeof require === "function"
    ? require("../shared/http-error-message.js")
    : global.WikiHttpErrorMessage;

  function mergeHeaders(options, headers) {
    return {
      ...options,
      headers: {
        ...(options.headers || {}),
        ...headers
      }
    };
  }

  function createWikiApiClient(apiBase, clientOptions = {}) {
    const base = apiBase || "";
    const fetchRequest = clientOptions.fetch || global.fetch.bind(global);

    function path(route) {
      return `${base}${route}`;
    }

    async function request(route, options = {}) {
      const response = await fetchRequest(path(route), {
        credentials: "same-origin",
        ...options
      });
      if (!response.ok) {
        const detail = await response.text();
        const safeDetail = httpErrorMessage.sanitizeHttpErrorMessage(detail, { status: response.status });
        if (response.status === 401 && !isAuthRoute(route)) {
          clientOptions.onUnauthorized?.({ route, status: response.status, detail: safeDetail });
        }
        throw new Error(safeDetail);
      }
      return response;
    }

    async function requestJson(route, options = {}) {
      const response = await request(route, options);
      return response.json();
    }

    function postJson(route, body = {}, options = {}) {
      return requestJson(route, mergeHeaders({
        ...options,
        method: "POST",
        body: JSON.stringify(body)
      }, { "Content-Type": "application/json" }));
    }

    function post(route, options = {}) {
      return requestJson(route, { ...options, method: options.method || "POST" });
    }

    function sourceArchiveUrl(sourceId, file, options = {}) {
      const suffix = options.download ? "&download=1" : "";
      return path(`/api/source-archive?sourceId=${encodeURIComponent(sourceId)}&file=${encodeURIComponent(file)}${suffix}`);
    }

    function sendClientLog(event, detail = {}) {
      return fetchRequest(path("/api/client-log"), mergeHeaders({
        method: "POST",
        body: JSON.stringify({ event, detail, at: new Date().toISOString() })
      }, { "Content-Type": "application/json" })).catch(() => {});
    }

    return {
      path,
      request,
      requestJson,
      post,
      postJson,
      sourceArchiveUrl,
      sendClientLog
    };
  }

  function isAuthRoute(route) {
    return String(route || "").startsWith("/api/auth/");
  }

  const api = { create: createWikiApiClient };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiApiClient = api;
})(typeof window !== "undefined" ? window : globalThis);
