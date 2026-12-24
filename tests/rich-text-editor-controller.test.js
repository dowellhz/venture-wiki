const assert = require("node:assert/strict");
const test = require("node:test");
require("../frontend/rich-text-editor-view.js");
const { create } = require("../frontend/rich-text-editor-controller.js");

function element(attrs = {}) {
  const listeners = {};
  return {
    ...attrs,
    value: attrs.value || "",
    dataset: attrs.dataset || {},
    classList: {
      values: new Set(),
      add(name) { this.values.add(name); },
      remove(name) { this.values.delete(name); },
      has(name) { return this.values.has(name); }
    },
    innerHTML: "",
    addEventListener(type, listener) { listeners[type] = listener; },
    dispatchEvent(event) {
      const type = typeof event === "string" ? event : event.type;
      if (listeners[type]) listeners[type](event);
    },
    querySelector(selector) {
      if (selector === "textarea" && this.innerHTML.includes("<textarea")) {
        const textarea = element({ value: "" });
        this.fallbackTextarea = textarea;
        return textarea;
      }
      if (selector === "[contenteditable='true']") return this.editable || null;
      return null;
    }
  };
}

test("rich text editor controller syncs company intro summary fields", () => {
  const introInput = element({ value: "完整公司简介" });
  const sectionInput = element();
  const controller = create({
    $: (selector) => selector === "#draftCompanyIntroInput" ? introInput : sectionInput,
    summarizeCompanyIntroSection: (value) => `摘要:${value}`
  });

  controller.bindCompanyIntroSync();
  introInput.dispatchEvent({ type: "input" });

  assert.equal(sectionInput.value, "摘要:完整公司简介");
});

test("rich text editor controller mounts editor and writes hidden input", () => {
  const container = element();
  container.editable = element();
  const hiddenInput = element();
  let onUpdate;
  const owner = {};
  const controller = create({
    $: (selector) => selector === "#draftCompanyIntroEditor" ? container : hiddenInput,
    formatEditorText: (value) => `formatted:${value}`,
    owner,
    editorApi: {
      createCompanyIntroEditor: ({ value, onUpdate: update }) => {
        onUpdate = update;
        return { value, destroy: () => {} };
      }
    }
  });

  controller.mountDraftCompanyIntroEditor("原文");
  onUpdate("新文本");

  assert.equal(hiddenInput.value, "新文本");
  assert.equal(owner.draftCompanyIntroEditor.value, "formatted:原文");
});

test("rich text editor controller falls back when editor runtime is missing", () => {
  const container = element();
  const hiddenInput = element();
  const controller = create({
    escapeHtml: (value) => String(value || ""),
    editorApi: {},
    owner: {}
  });

  controller.mountGenericRichTextEditor({ container, hiddenInput, initialValue: "正文" });

  assert.equal(container.classList.has("company-intro-editor-fallback"), true);
  assert.match(container.innerHTML, /textarea/);
});
