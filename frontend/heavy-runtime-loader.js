(function initWikiHeavyRuntimeLoader(global) {
  const MODULES = Object.freeze({
    tiptap: {
      src: "./vendor/tiptap-company-intro-editor.js?v=4",
      globalName: "WikiTiptapCompanyIntro",
      selector: "#entryEditCompanyIntroEditor, #draftCompanyIntroEditor, [data-section-editor-title], [data-entry-section-editor-title]"
    },
    researchGraph: {
      src: "./vendor/research-graph-renderer.js?v=12",
      globalName: "WikiResearchGraphRenderer",
      selector: "[data-research-graph-canvas], [data-research-graph-candidates]"
    }
  });
  const requests = new Map();

  function ensure(moduleName) {
    const config = MODULES[moduleName];
    if (!config) return Promise.reject(new Error(`Unknown heavy runtime: ${moduleName}`));
    if (global[config.globalName]) return Promise.resolve(global[config.globalName]);
    if (requests.has(moduleName)) return requests.get(moduleName);
    const request = loadScript(config.src)
      .then(() => {
        const loaded = global[config.globalName];
        if (!loaded) throw new Error(`${config.globalName} did not initialize`);
        dispatch(moduleName, "ready");
        return loaded;
      })
      .catch((error) => {
        requests.delete(moduleName);
        renderLoadError(config.selector, error);
        dispatch(moduleName, "error", error);
        throw error;
      });
    requests.set(moduleName, request);
    return request;
  }

  function loadScript(src) {
    const documentRef = global.document;
    if (!documentRef?.createElement) return Promise.reject(new Error("Document unavailable"));
    return new Promise((resolve, reject) => {
      const existing = documentRef.querySelector(`script[data-heavy-runtime-src="${cssEscape(src)}"]`);
      if (existing) {
        existing.addEventListener("load", resolve, { once: true });
        existing.addEventListener("error", () => reject(new Error(`脚本加载失败：${src}`)), { once: true });
        return;
      }
      const script = documentRef.createElement("script");
      script.src = src;
      script.async = true;
      script.dataset.heavyRuntimeSrc = src;
      script.addEventListener("load", resolve, { once: true });
      script.addEventListener("error", () => reject(new Error(`脚本加载失败：${src}`)), { once: true });
      (documentRef.head || documentRef.documentElement).appendChild(script);
    });
  }

  function observe() {
    const documentRef = global.document;
    if (!documentRef?.documentElement || typeof global.MutationObserver !== "function") return;
    scan(documentRef);
    const observer = new global.MutationObserver((records) => {
      for (const record of records || []) {
        for (const node of record.addedNodes || []) {
          if (node?.nodeType === 1) scan(node);
        }
      }
    });
    observer.observe(documentRef.documentElement, { childList: true, subtree: true });
  }

  function scan(root) {
    for (const [moduleName, config] of Object.entries(MODULES)) {
      if (matchesOrContains(root, config.selector)) ensure(moduleName).catch(() => {});
    }
  }

  function matchesOrContains(root, selector) {
    return Boolean(root?.matches?.(selector) || root?.querySelector?.(selector));
  }

  function renderLoadError(selector, error) {
    global.document?.querySelectorAll?.(selector)?.forEach((element) => {
      if (element.querySelector?.("[data-heavy-runtime-error]")) return;
      const message = global.document.createElement("p");
      message.dataset.heavyRuntimeError = "1";
      message.className = "resource-error";
      message.textContent = `功能资源加载失败：${error?.message || error}`;
      element.appendChild(message);
    });
  }

  function dispatch(moduleName, status, error = null) {
    if (typeof global.CustomEvent !== "function" || typeof global.dispatchEvent !== "function") return;
    global.dispatchEvent(new global.CustomEvent("wiki:heavy-runtime", {
      detail: { moduleName, status, error: error?.message || "" }
    }));
  }

  function cssEscape(value = "") {
    if (global.CSS?.escape) return global.CSS.escape(String(value));
    return String(value).replace(/["\\]/g, "\\$&");
  }

  const api = { MODULES, ensure, scan };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiHeavyRuntimeLoader = api;
  if (global.document?.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", observe, { once: true });
  } else {
    observe();
  }
})(typeof window !== "undefined" ? window : globalThis);
