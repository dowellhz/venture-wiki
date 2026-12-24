"use strict";

const { Result } = require("../shared/result.js");

function createPresentationRendererGateway({
  primary = null,
  fallback = null,
  primaryName = "primary",
  fallbackName = "fallback",
  describeFallback = defaultFallbackDescription
} = {}) {
  async function render(plan, context = {}) {
    let warning = "";
    const primaryEnabled = Boolean(primary?.isEnabled?.());
    if (primaryEnabled && context.skipPrimaryRenderer) {
      warning = describeFallback({
        renderer: primaryName,
        error: "外部生成尝试已保留或送达状态不确定，恢复时不重复调用"
      });
    } else if (primaryEnabled) {
      const rendered = await safelyRender(primary, plan, context);
      if (rendered.ok) return Result.ok({ ...rendered, renderer: primaryName });
      warning = describeFallback({ renderer: primaryName, error: rendered.error });
    }
    if (!fallback?.render) return Result.fail(warning || "PPT renderer unavailable");
    const rendered = await safelyRender(fallback, plan, context);
    if (!rendered.ok) return Result.fail(rendered.error, { warning });
    return Result.ok({
      ...normalizeRendererOutput(rendered),
      renderer: fallbackName,
      warning
    });
  }

  return {
    isPrimaryEnabled: () => Boolean(primary?.isEnabled?.()),
    render
  };
}

async function safelyRender(renderer, plan, context) {
  try {
    const rendered = await renderer.render(plan, context);
    if (rendered?.ok === false) return rendered;
    return Result.ok(normalizeRendererOutput(rendered));
  } catch (error) {
    return Result.fail(error);
  }
}

function normalizeRendererOutput(value) {
  if (Buffer.isBuffer(value)) return { buffer: value };
  return value && typeof value === "object" ? value : {};
}

function defaultFallbackDescription({ renderer, error }) {
  return `${renderer} 自动回退：${error}`;
}

module.exports = { createPresentationRendererGateway };
