(function initWikiIngestActionDomUtils(global) {
  function clearIngestInputs({ fileInput, pasteInput, nameInput, requirementsInput } = {}) {
    if (fileInput) fileInput.value = "";
    if (pasteInput) pasteInput.value = "";
    if (nameInput) nameInput.value = "";
    if (requirementsInput) requirementsInput.value = "";
  }

  function setSubmitButtonLoading(button, loading, label = "") {
    if (!button) return;
    button.disabled = Boolean(loading);
    setBooleanAttribute(button, "aria-busy", Boolean(loading));
    if (label) button.textContent = label;
  }

  function setBooleanAttribute(element, name, enabled) {
    if (!element) return;
    if (typeof element.toggleAttribute === "function") {
      element.toggleAttribute(name, enabled);
      return;
    }
    if (enabled) {
      if (typeof element.setAttribute === "function") element.setAttribute(name, "");
      else element[name] = "";
      return;
    }
    if (typeof element.removeAttribute === "function") element.removeAttribute(name);
    else delete element[name];
  }

  const api = { clearIngestInputs, setSubmitButtonLoading };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestActionDomUtils = api;
})(typeof window !== "undefined" ? window : globalThis);
