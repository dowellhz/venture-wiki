(function initWikiAppClientLogService(global) {
  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null
    } = deps;

    function serialize(detail) {
      if (!detail) return detail;
      if (detail instanceof Error) {
        return { name: detail.name, message: detail.message, stack: detail.stack || "" };
      }
      try {
        JSON.stringify(detail);
        return detail;
      } catch {
        return String(detail);
      }
    }

    function send(event, detail = {}) {
      if (!apiBase || !apiClient) return;
      apiClient.sendClientLog(event, detail);
    }

    return {
      serialize,
      send,
      warn: (message, detail) => send("warn", { message, detail: serialize(detail) }),
      error: (message, detail) => send("error", { message, detail: serialize(detail) })
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppClientLogService = api;
})(typeof window !== "undefined" ? window : globalThis);
