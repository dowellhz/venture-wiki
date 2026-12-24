"use strict";

function reportPresentationSlideProgress(context, slidePlan, index, slideCount) {
  context.reportProgress?.({
    stage: "rendering_page",
    stageIndex: index + 1,
    slideIndex: index + 1,
    slideCount,
    slideId: slidePlan.slideId || "",
    status: "rendered",
    message: `已生成第 ${index + 1}/${slideCount} 页：${String(slidePlan.title || "未命名页面")}`
  });
}

module.exports = { reportPresentationSlideProgress };
