(function initWikiRuntimeConfigFormView(global) {
  function create(deps = {}) {
    const {
      query = () => null,
      documentRef = global.document,
      cssEscape = (value) => global.CSS?.escape?.(String(value || "")) || String(value || "")
    } = deps;

    function readInputValue(selector) {
      const input = query(selector);
      return input ? input.value.trim() : "";
    }

    function readSecretInputValue(selector) {
      return readSecretElementValue(query(selector));
    }

    function readSecretElementValue(input) {
      if (!input) return "";
      const value = input.value.trim();
      const currentMask = input.dataset.currentMask || "";
      return value && value !== currentMask ? value : "";
    }

    function readFeishuConnectionForms() {
      return Array.from(documentRef.querySelectorAll("[data-feishu-connection]"))
        .map((form) => {
          const field = (name) => form.querySelector(`[data-feishu-field="${name}"]`);
          const secret = (name) => readSecretElementValue(form.querySelector(`[data-feishu-secret="${name}"]`) || field(name));
          return {
            id: field("id")?.value || "",
            name: field("name")?.value?.trim() || "",
            enabled: field("enabled")?.value || "0",
            subscriptionMode: field("subscriptionMode")?.value || "",
            appId: secret("appId"),
            appSecret: secret("appSecret"),
            verificationToken: secret("verificationToken"),
            testReceiveIdType: "open_id",
            testReceiveId: "",
            baseUrl: ""
          };
        })
        .filter((item) => item.id || item.name || item.appId || item.appSecret || item.verificationToken);
    }

    function readStartupSiteToggles() {
      return Array.from(documentRef.querySelectorAll("[data-runtime-startup-site]")).reduce((acc, input) => {
        const key = input.dataset.runtimeStartupSite || "";
        if (key) acc[key] = input.value || "1";
        return acc;
      }, {});
    }

    function toggleFeishuConnectionEditor(index) {
      const form = documentRef.querySelector(`[data-feishu-connection="${cssEscape(String(index))}"]`);
      if (!form) return;
      form.classList.toggle("is-collapsed");
    }

    function updateFeishuVerificationVisibility(select) {
      const form = select?.closest("[data-feishu-connection]");
      const field = form?.querySelector(".feishu-verification-field");
      if (!field) return;
      field.classList.toggle("is-hidden", select.value !== "webhook");
    }

    return {
      readInputValue,
      readSecretInputValue,
      readSecretElementValue,
      readFeishuConnectionForms,
      readStartupSiteToggles,
      toggleFeishuConnectionEditor,
      updateFeishuVerificationVisibility
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiRuntimeConfigFormView = api;
})(typeof window !== "undefined" ? window : globalThis);
