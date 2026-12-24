(function initWikiQaEventsController(global) {
  function create(deps = {}) {
    const {
      documentRef = global.document,
      query = (selector) => documentRef.querySelector(selector)
    } = deps;

    function bindQaEvents(actions = {}) {
      const qaForm = query("#qaForm");
      const qaQuestion = query("#qaQuestion");
      qaForm?.addEventListener("submit", actions.askQuestion);
      qaQuestion?.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        qaForm?.requestSubmit();
      });
      documentRef.querySelector(".qa-clear-history")?.addEventListener("click", actions.clearQaHistory);
      documentRef.querySelectorAll(".qa-suggestions button").forEach((button) => {
        button.addEventListener("click", () => actions.fillQaQuestion(button.textContent || ""));
      });
      documentRef.addEventListener("submit", (event) => {
        const form = event.target.closest("[data-entry-qa-form]");
        if (!form) return;
        actions.askEntryQuestion(event, form.dataset.entryQaForm);
      });
      documentRef.addEventListener("keydown", (event) => {
        const input = event.target.closest("[data-entry-qa-question]");
        if (!input || event.key !== "Enter" || event.shiftKey || event.isComposing) return;
        const form = input.closest("[data-entry-qa-form]");
        if (!form) return;
        event.preventDefault();
        form.requestSubmit();
      });
    }

    return { bindQaEvents };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiQaEventsController = api;
})(typeof window !== "undefined" ? window : globalThis);
