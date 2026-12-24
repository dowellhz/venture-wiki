"use strict";

const { Result } = require("../../shared/result.js");
const {
  ENGINEER_NOTEBOOK_TEMPLATE_SPEC
} = require("./presentation-engineer-notebook-template.js");

function createPresentationLayoutRegistry({ templates = [ENGINEER_NOTEBOOK_TEMPLATE_SPEC] } = {}) {
  const templateMap = new Map();
  const layoutMap = new Map();
  for (const template of templates) {
    if (!template?.id || !Array.isArray(template.layouts)) {
      return Result.fail("Presentation layout registry received an invalid template");
    }
    if (templateMap.has(template.id)) {
      return Result.fail(`Presentation layout registry contains duplicate template: ${template.id}`);
    }
    templateMap.set(template.id, template);
    for (const layout of template.layouts) {
      const key = layoutKey(template.id, layout.id);
      if (layoutMap.has(key)) {
        return Result.fail(`Presentation layout registry contains duplicate layout: ${key}`);
      }
      layoutMap.set(key, layout);
    }
  }

  function getTemplate(templateId) {
    return templateMap.get(String(templateId || "")) || null;
  }

  function getLayout(templateId, layoutId) {
    return layoutMap.get(layoutKey(templateId, layoutId)) || null;
  }

  function listCompatible({ templateId, kind, family } = {}) {
    const template = getTemplate(templateId);
    if (!template) return [];
    return template.layouts.filter((layout) => (
      (!kind || layout.kinds.includes(kind))
      && (!family || layout.family === family)
    ));
  }

  function getFallback({ templateId, kind } = {}) {
    return listCompatible({ templateId, kind }).find((layout) => layout.fallback) || null;
  }

  return Result.ok({
    registry: Object.freeze({ getFallback, getLayout, getTemplate, listCompatible })
  });
}

function layoutKey(templateId, layoutId) {
  return `${String(templateId || "")}\u0000${String(layoutId || "")}`;
}

const defaultRegistry = createPresentationLayoutRegistry();
if (!defaultRegistry.ok) throw new Error(defaultRegistry.error);

const DEFAULT_PRESENTATION_LAYOUT_REGISTRY = defaultRegistry.registry;

module.exports = {
  DEFAULT_PRESENTATION_LAYOUT_REGISTRY,
  createPresentationLayoutRegistry
};
