(function initWikiUsCompanyStatusLabels(global) {
  function candidateMainStatusText(status) {
    const normalized = String(status || "discovered");
    const labels = {
      discovered: "已发现",
      discovered_weak: "待核验发现",
      enrichment_pending: "自动处理中",
      evidence_pending: "等待新证据",
      entity_review_required: "实体待核验",
      low_confidence: "低置信",
      auto_publish_ready: "可生成条目",
      linked_existing_candidate: "待确认链接",
      linked_existing: "已链接已有公司",
      published_new: "已生成公司条目",
      archived_low_confidence: "已忽略",
      archived_china_company: "中国公司归档",
      failed: "失败"
    };
    return labels[normalized] || normalized;
  }

  function ingestStatusText(item = {}) {
    const labels = {
      queued: "入库排队中",
      running: "入库生成中",
      completed: "入库已完成",
      failed: "入库失败",
      cancelled: "入库已取消",
      missing: "入库任务不存在"
    };
    return labels[String(item.ingestStatus || "")] || `入库${item.ingestStatus}`;
  }

  const api = {
    candidateMainStatusText,
    ingestStatusText
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyStatusLabels = api;
})(typeof window !== "undefined" ? window : globalThis);
