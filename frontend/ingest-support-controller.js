(function initWikiIngestSupportController(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      localStorage: storage = null,
      uploaderCacheKey = "enterprise-ai-wiki-uploaders-v1",
      lastUploaderKey = "enterprise-ai-wiki-last-uploader-v1",
      defaultUploader = "研究员 A",
      escapeHtml = (value) => String(value || ""),
      ingestViewModel,
      apiBase = "",
      apiClient = null,
      render = () => {},
      ingestSupportView = global.WikiIngestSupportView?.create?.({ query: $, escapeHtml })
    } = deps;

    function store() {
      return storage || global.localStorage;
    }

    function sanitizeFailureMessage(value) {
      const text = String(value || "").trim();
      if (!text) return "";
      if (/<!doctype\s+html|<html[\s>]/i.test(text)) {
        const title = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
        const heading = text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "";
        const plain = stripHtml(title || heading || text);
        if (/502|bad gateway/i.test(plain || text)) return "行业 Deep Research 失败：远端服务返回 502 Bad Gateway，已过滤错误页，请稍后重新提交。";
        return `后台处理失败：远端返回 HTML 错误页${plain ? `：${plain.slice(0, 160)}` : ""}`;
      }
      return stripHtml(text).replace(/\s+/g, " ").slice(0, 500);
    }

    function stripHtml(value) {
      return String(value || "")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, "\"")
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
    }

    function loadUploaderCache() {
      try {
        const cached = JSON.parse(store().getItem(uploaderCacheKey) || "[]");
        return Array.isArray(cached) ? cached.filter(Boolean) : [];
      } catch {
        return [];
      }
    }

    function rememberUploader(name) {
      const normalized = String(name || "").trim();
      if (!normalized) return;
      const uploaders = [normalized, ...loadUploaderCache().filter((item) => item !== normalized)].slice(0, 20);
      store().setItem(uploaderCacheKey, JSON.stringify(uploaders));
      store().setItem(lastUploaderKey, normalized);
      renderUploaderSuggestions();
    }

    function renderUploaderSuggestions() {
      ingestSupportView?.renderUploaderSuggestions?.(loadUploaderCache());
    }

    function hydrateUploaderInput() {
      renderUploaderSuggestions();
      ingestSupportView?.hydrateUploaderInput?.(store().getItem(lastUploaderKey) || loadUploaderCache()[0] || defaultUploader);
    }

    function cancelIngestPending() {
      const pending = ingestViewModel.cancelPending();
      if (!pending) return;
      render();
      if (apiBase && apiClient && pending.jobId) {
        apiClient.postJson("/api/jobs/cancel", { jobId: pending.jobId, actor: pending.uploader || "当前用户" }).catch(() => {});
      }
    }

    return {
      sanitizeFailureMessage,
      stripHtml,
      loadUploaderCache,
      rememberUploader,
      renderUploaderSuggestions,
      hydrateUploaderInput,
      cancelIngestPending
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestSupportController = api;
})(typeof window !== "undefined" ? window : globalThis);
