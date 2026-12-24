"use strict";

function buildCurrentEntrySource(entry, { id, now, cleanText }) {
  const sectionText = Object.entries(entry.sections || {})
    .map(([title, body]) => `## ${title}\n${body || ""}`)
    .join("\n\n");
  const text = cleanText([
    `# ${entry.title}`,
    entry.summary ? `摘要：${entry.summary}` : "",
    entry.companyIntro ? `公司介绍：${entry.companyIntro}` : "",
    sectionText
  ].filter(Boolean).join("\n\n"));
  return {
    id: id("src_current"),
    type: "当前正文",
    title: `${entry.title} 当前正文快照`,
    uploader: "系统",
    channel: "条目重新生成",
    createdAt: now(),
    fileVersion: "重新生成快照",
    path: "",
    summary: "重新生成时自动保存的当前条目正文，用于和新增来源一起生成待更新内容。",
    parsedText: text,
    publicPages: [],
    usedBy: [entry.id],
    verified: "系统快照"
  };
}

function emitEntryDraftFieldUpdateEvents(entry, draft, context = {}) {
  if (!context.reportProgress || !entry || !draft) return;
  const base = {
    stage: "field-update",
    stageIndex: 3,
    entryId: entry.id || "",
    entryTitle: entry.title || draft.title || "",
    status: "ready"
  };
  const fields = [
    { fieldKind: "summary", field: "摘要", before: entry.summary || "", after: draft.summary || "" },
    { fieldKind: "companyIntro", field: entry.type === "公司" ? "公司介绍" : "正文", before: entry.companyIntro || "", after: draft.companyIntro || "" },
    ...Object.entries(draft.sections || {}).map(([field, after]) => ({
      fieldKind: "section",
      field,
      before: entry.sections?.[field] || "",
      after: String(after || "")
    }))
  ];
  for (const item of fields) {
    if (!String(item.after || "").trim()) continue;
    context.reportProgress({
      ...base,
      ...item,
      message: `AI 已生成「${item.field}」，正在更新详情页。`,
      detail: String(item.after || "").slice(0, 180)
    });
  }
}

module.exports = {
  buildCurrentEntrySource,
  emitEntryDraftFieldUpdateEvents
};
