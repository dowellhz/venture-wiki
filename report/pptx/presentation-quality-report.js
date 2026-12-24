"use strict";

const { Result } = require("../../shared/result.js");
const {
  ENGINEER_NOTEBOOK_THEME_SPEC
} = require("./presentation-engineer-notebook-theme.js");
const {
  DEFAULT_PRESENTATION_LAYOUT_REGISTRY
} = require("./presentation-layout-registry.js");
const {
  layoutFitsCapacity
} = require("./presentation-layout-resolver.js");
const {
  isPresentationTitleWithinBudget
} = require("./presentation-title-policy.js");
const {
  validatePresentationThemeSpec
} = require("./presentation-theme-spec.js");
const {
  validatePresentationStyleManifest
} = require("./presentation-style-manifest.js");
const {
  validatePresentationPlanBatches
} = require("./presentation-plan-batch-service.js");

const BLOCKING_SEVERITIES = new Set(["critical", "high"]);
const MAXIMUM_SLIDES = 30;

function createPresentationQualityReport({
  plan = {},
  theme = ENGINEER_NOTEBOOK_THEME_SPEC,
  phase = "pre_render",
  inspection = null,
  grounding = null,
  geometry = null,
  renderer = "",
  rendererWarning = "",
  generationDurationMs = null,
  attempt = 1
} = {}) {
  const issues = [
    ...inspectTheme(theme),
    ...inspectStyleManifest(plan),
    ...inspectPlanningBatches(plan),
    ...inspectPlan(plan),
    ...inspectRender({ inspection, grounding, geometry, rendererWarning })
  ];
  const blockingIssues = issues.filter((issue) => issue.blocking);
  const report = {
    version: 2,
    phase,
    ok: blockingIssues.length === 0,
    status: blockingIssues.length ? "failed" : issues.length ? "warning" : "passed",
    issues,
    blockingIssues,
    pageReports: buildPageReports(plan, issues, geometry),
    metrics: buildMetrics(plan, {
      renderer,
      generationDurationMs,
      attempt,
      inspectedBytes: inspection?.bytes,
      inspectedSlideCount: inspection?.slideCount,
      geometryMetrics: geometry?.metrics
    })
  };
  return Result.ok({ report: deepFreeze(report) });
}

function inspectPlanningBatches(plan) {
  const validation = validatePresentationPlanBatches(plan);
  return validation.ok ? [] : [issue(
    "presentation_planning_batches_invalid",
    "structure",
    "high",
    validation.error,
    { repairable: true }
  )];
}

function inspectStyleManifest(plan) {
  if (plan?.profile !== "vc-light") return [];
  const validation = validatePresentationStyleManifest(plan.styleManifest);
  return validation.ok ? [] : [issue(
    "presentation_style_manifest_invalid",
    "theme",
    "high",
    validation.error,
    { repairable: true }
  )];
}

function inspectTheme(theme) {
  const validation = validatePresentationThemeSpec(theme);
  if (!validation.ok) {
    return [issue("presentation_theme_invalid", "theme", "critical", validation.error, {
      repairable: false
    })];
  }
  if (Number(theme.minimumFontSizes?.body) < 16) {
    return [issue(
      "presentation_body_font_below_release_minimum",
      "theme",
      "high",
      "PPT 正文字号下限低于 16pt",
      { repairable: true }
    )];
  }
  return [];
}

function inspectPlan(plan) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.slides)) {
    return [issue("presentation_plan_missing", "structure", "critical", "PPT 页面规划缺失", {
      repairable: false
    })];
  }
  const issues = [];
  if (plan.slides.length < 2) {
    issues.push(issue("presentation_slide_count_too_small", "structure", "critical", "PPT 至少需要 2 页", {
      repairable: false
    }));
  }
  if (plan.slides.length > MAXIMUM_SLIDES) {
    issues.push(issue(
      "presentation_slide_count_exceeded",
      "density",
      "high",
      `PPT 页数 ${plan.slides.length} 超过上限 ${MAXIMUM_SLIDES}`,
      { repairable: true }
    ));
  }
  const seenSlideIds = new Set();
  let repeatedSkeletons = 0;
  let previousSkeleton = "";
  for (const [index, slide] of plan.slides.entries()) {
    const slideContext = slideIssueContext(slide, index);
    const slideId = String(slide?.slideId || "");
    if (!/^slide-[0-9a-f]{16}$/.test(slideId)) {
      issues.push(issue("presentation_slide_id_invalid", "structure", "high", "页面缺少合法稳定 slideId", {
        ...slideContext,
        repairable: true
      }));
    } else if (seenSlideIds.has(slideId)) {
      issues.push(issue("presentation_slide_id_duplicate", "structure", "high", "页面 slideId 重复", {
        ...slideContext,
        repairable: true
      }));
    }
    if (slideId) seenSlideIds.add(slideId);
    if (!String(slide?.title || "").trim()) {
      issues.push(issue("presentation_slide_title_missing", "structure", "high", "页面标题为空", {
        ...slideContext,
        repairable: true
      }));
    } else if (slide.kind !== "cover" && !isPresentationTitleWithinBudget(slide.title)) {
      issues.push(issue("presentation_slide_title_long", "density", "medium", "页面标题超过单行预算", {
        ...slideContext,
        repairable: true,
        blocking: false
      }));
    }
    const contentCharacters = presentationNarrativeContentCharacters(slide);
    if (contentCharacters > 0 && contentCharacters < 24) {
      issues.push(issue(
        "presentation_slide_content_sparse",
        "density",
        "medium",
        "页面可见正文过少，建议合并相邻结论或补充已有 takeaway",
        { ...slideContext, repairable: true, blocking: false, detail: { contentCharacters } }
      ));
    }
    const layout = resolveLayout(plan, slide);
    if (!layout) {
      issues.push(issue("presentation_layout_missing", "layout", "high", "页面缺少已注册的确定性布局", {
        ...slideContext,
        repairable: true
      }));
    } else if (!layoutFitsCapacity(layout, slide)) {
      issues.push(issue("presentation_layout_capacity_exceeded", "layout", "high", "页面内容超过布局容量", {
        ...slideContext,
        repairable: true
      }));
    }
    const skeleton = String(slide?.resolvedLayout?.visualSkeleton || "");
    repeatedSkeletons = skeleton && skeleton === previousSkeleton ? repeatedSkeletons + 1 : 1;
    if (skeleton && repeatedSkeletons > 2 && !slide.continuation) {
      issues.push(issue(
        "presentation_layout_rhythm_repeated",
        "layout",
        "medium",
        "非延续页面连续三页使用同一视觉骨架",
        { ...slideContext, repairable: true, blocking: false }
      ));
    }
    previousSkeleton = skeleton;
  }
  for (const warning of plan.presentationWarnings || []) {
    issues.push(issue(
      String(warning?.code || "presentation_plan_warning"),
      "layout",
      "low",
      `页面规划 warning：${String(warning?.code || "unknown")}`,
      {
        slideIndex: Number(warning?.slideIndex || 0) || null,
        repairable: false,
        blocking: false,
        detail: warning
      }
    ));
  }
  return issues;
}

function inspectRender({ inspection, grounding, geometry, rendererWarning }) {
  const issues = [];
  if (inspection?.ok === false) {
    issues.push(issue("presentation_ooxml_invalid", "rendering", "critical", inspection.error, {
      repairable: true
    }));
  }
  if (grounding?.ok === false) {
    issues.push(issue(
      groundingCategory(grounding.error) === "numbers"
        ? "presentation_rendered_numbers_drift"
        : "presentation_rendered_content_drift",
      groundingCategory(grounding.error),
      "high",
      grounding.error || "PPT 渲染结果与页面规划不一致",
      { repairable: true }
    ));
  }
  if (geometry?.ok === false) {
    issues.push(issue(
      "presentation_geometry_inspection_failed",
      "geometry",
      "critical",
      geometry.error || "PPT 画布几何审计失败",
      { repairable: true }
    ));
  } else {
    for (const finding of geometry?.issues || []) {
      issues.push(issue(
        finding.code || "presentation_geometry_issue",
        finding.category || "geometry",
        finding.severity || "medium",
        finding.message,
        {
          blocking: finding.blocking,
          repairable: finding.repairable !== false,
          slideId: finding.slideId,
          slideIndex: finding.slideIndex,
          elementId: finding.elementId,
          elementName: finding.elementName,
          relatedElementId: finding.relatedElementId,
          box: finding.box,
          detail: finding.detail
        }
      ));
    }
  }
  if (rendererWarning) {
    issues.push(issue("presentation_renderer_warning", "rendering", "medium", rendererWarning, {
      repairable: false,
      blocking: false
    }));
  }
  return issues;
}

function buildPageReports(plan, issues, geometry) {
  return (plan.slides || []).map((slide, index) => {
    const slideIndex = index + 1;
    const slideId = String(slide?.slideId || "");
    const pageIssues = issues.filter((finding) => (
      finding.slideIndex === slideIndex || (slideId && finding.slideId === slideId)
    ));
    const blockingIssues = pageIssues.filter((finding) => finding.blocking);
    const geometryPage = geometry?.slides?.find((item) => item.slideIndex === slideIndex);
    return {
      slideIndex,
      slideId,
      title: String(slide?.title || ""),
      status: blockingIssues.length ? "failed" : pageIssues.length ? "warning" : "passed",
      ok: blockingIssues.length === 0,
      issues: pageIssues,
      blockingIssues,
      metrics: geometryPage?.metrics || {}
    };
  });
}

function resolveLayout(plan, slide) {
  const templateId = String(slide?.resolvedLayout?.templateId || plan.templateId || "");
  const layoutId = String(slide?.resolvedLayout?.layoutId || "");
  return DEFAULT_PRESENTATION_LAYOUT_REGISTRY.getLayout(templateId, layoutId);
}

function buildMetrics(plan, metadata) {
  const slides = Array.isArray(plan?.slides) ? plan.slides : [];
  const layouts = countBy(slides, (slide) => slide?.resolvedLayout?.layoutId || "unresolved");
  const kinds = countBy(slides, (slide) => slide?.kind || "unknown");
  const sparseSlideCount = slides.filter((slide) => {
    const count = presentationNarrativeContentCharacters(slide);
    return count > 0 && count < 24;
  }).length;
  return {
    slideCount: slides.length,
    planningBatchCount: Array.isArray(plan?.planningBatches) ? plan.planningBatches.length : 0,
    layoutDistribution: layouts,
    kindDistribution: kinds,
    sparseSlideCount,
    warningCount: Array.isArray(plan?.presentationWarnings) ? plan.presentationWarnings.length : 0,
    renderer: String(metadata.renderer || ""),
    attempt: Math.max(1, Number(metadata.attempt) || 1),
    generationDurationMs: finiteOrNull(metadata.generationDurationMs),
    inspectedBytes: finiteOrNull(metadata.inspectedBytes),
    inspectedSlideCount: finiteOrNull(metadata.inspectedSlideCount),
    geometry: metadata.geometryMetrics || null
  };
}

function presentationNarrativeContentCharacters(slide = {}) {
  const fields = {
    bullets: [slide.bullets, slide.takeaway],
    thesis: [slide.statement, slide.support, slide.takeaway],
    deal: [slide.company, slide.round, slide.amount, slide.thesis, slide.highlights, slide.risks]
  }[slide.kind];
  if (!fields) return 0;
  return Array.from(collectPresentationText(fields).replace(/\s+/g, "")).length;
}

function collectPresentationText(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(collectPresentationText).join(" ");
  if (!value || typeof value !== "object") return "";
  return Object.values(value).map(collectPresentationText).join(" ");
}

function countBy(values, selector) {
  return Object.fromEntries(Array.from(values.reduce((counts, value) => {
    const key = String(selector(value) || "unknown");
    counts.set(key, (counts.get(key) || 0) + 1);
    return counts;
  }, new Map())).sort(([left], [right]) => left.localeCompare(right)));
}

function issue(code, category, severity, message, options = {}) {
  const blocking = options.blocking ?? BLOCKING_SEVERITIES.has(severity);
  return {
    code,
    category,
    severity,
    blocking,
    repairable: Boolean(options.repairable),
    message: String(message || code),
    slideId: options.slideId || "",
    slideIndex: options.slideIndex || null,
    elementId: options.elementId || "",
    elementName: options.elementName || "",
    relatedElementId: options.relatedElementId || "",
    ...(options.box ? { box: options.box } : {}),
    ...(options.detail ? { detail: options.detail } : {})
  };
}

function slideIssueContext(slide, index) {
  return {
    slideId: String(slide?.slideId || ""),
    slideIndex: index + 1
  };
}

function groundingCategory(error) {
  return /数字|number|numeric/i.test(String(error || "")) ? "numbers" : "facts";
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

module.exports = {
  BLOCKING_SEVERITIES,
  MAXIMUM_SLIDES,
  createPresentationQualityReport
};
