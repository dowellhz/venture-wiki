"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../../shared/result.js");
const {
  ENGINEER_NOTEBOOK_TEMPLATE_SPEC
} = require("./presentation-engineer-notebook-template.js");
const {
  ENGINEER_NOTEBOOK_THEME_SPEC
} = require("./presentation-engineer-notebook-theme.js");
const {
  VC_PRESENTATION_DESIGN_VERSION
} = require("./presentation-vc-design-playbook.js");

const PRESENTATION_STYLE_MANIFEST_VERSION = 1;

function createPresentationStyleManifest({
  template = ENGINEER_NOTEBOOK_TEMPLATE_SPEC,
  theme = ENGINEER_NOTEBOOK_THEME_SPEC,
  designVersion = VC_PRESENTATION_DESIGN_VERSION
} = {}) {
  if (!template?.id || !template?.version || !Array.isArray(template.layouts)) {
    return Result.fail("PPT style manifest 需要有效模板");
  }
  if (!theme?.id || !theme?.version || !theme?.canvas || !theme?.fonts) {
    return Result.fail("PPT style manifest 需要有效主题");
  }
  const content = {
    version: PRESENTATION_STYLE_MANIFEST_VERSION,
    designVersion: String(designVersion || ""),
    template: {
      id: template.id,
      version: template.version,
      themeId: template.themeId
    },
    theme: {
      id: theme.id,
      version: theme.version,
      layout: theme.layout,
      canvas: theme.canvas,
      fonts: theme.fonts,
      minimumFontSizes: theme.minimumFontSizes,
      semanticColors: semanticColors(theme)
    },
    layouts: template.layouts.map((layout) => ({
      id: layout.id,
      family: layout.family,
      kinds: layout.kinds,
      visualSkeleton: layout.visualSkeleton,
      capacity: layout.capacity
    }))
  };
  const fingerprint = fingerprintValue(content);
  return Result.ok({ manifest: deepFreeze({ ...content, fingerprint }) });
}

function validatePresentationStyleManifest(manifest = {}, {
  expected = DEFAULT_PRESENTATION_STYLE_MANIFEST
} = {}) {
  if (!manifest || typeof manifest !== "object") {
    return Result.fail("PPT style manifest 缺失");
  }
  const { fingerprint, ...content } = manifest;
  if (!fingerprint || fingerprintValue(content) !== fingerprint) {
    return Result.fail("PPT style manifest 指纹无效");
  }
  if (expected && fingerprint !== expected.fingerprint) {
    return Result.fail("PPT style manifest 与当前设计版本不一致", {
      expectedFingerprint: expected.fingerprint,
      actualFingerprint: fingerprint
    });
  }
  return Result.ok({ manifest });
}

function semanticColors(theme) {
  return {
    page: theme.components?.page?.background,
    structure: theme.components?.content?.title,
    data: theme.components?.chart?.palette?.[0],
    comparison: theme.components?.table?.accent,
    positive: theme.components?.risk?.positive,
    warning: theme.components?.risk?.warning,
    negative: theme.components?.risk?.negative
  };
}

function fingerprintValue(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

const defaultManifest = createPresentationStyleManifest();
if (!defaultManifest.ok) throw new Error(defaultManifest.error);
const DEFAULT_PRESENTATION_STYLE_MANIFEST = defaultManifest.manifest;

module.exports = {
  DEFAULT_PRESENTATION_STYLE_MANIFEST,
  PRESENTATION_STYLE_MANIFEST_VERSION,
  createPresentationStyleManifest,
  fingerprintValue,
  validatePresentationStyleManifest
};
