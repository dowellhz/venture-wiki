function buildFeishuSourceRows(entry, state) {
  const sources = (entry?.sourceIds || [])
    .map((sourceId) => (state.sources || []).find((source) => source.id === sourceId))
    .filter(Boolean);
  let count = 0;
  return sources.flatMap((source) => {
    const refs = citationRefsForFeishuSource(source);
    const rows = refs.length ? refs.map((ref) => ({ source, ref })) : [{ source, ref: null }];
    return rows.map((row) => {
      count += 1;
      const ref = row.ref;
      return {
        ...row,
        index: count,
        no: "S" + count,
        title: ref?.sourceTitle || source.title || "来源 " + count,
        summary: ref?.summary || source.summary || "",
        typeLabel: ref?.typeLabel || source.type || source.channel || "其他"
      };
    });
  });
}

function citationRefsForFeishuSource(source) {
  const refs = [];
  if (!source) return refs;
  const publicPages = Array.isArray(source.publicPages) ? source.publicPages : [];
  const hasUploadedFile = Boolean(
    source.uploadedFile?.text ||
    source.originalPath ||
    source.sourcePriority === "upload-first" ||
    /^browser-local:|^pasted:|^feishu-file:/i.test(String(source.path || "")) ||
    (source.archivePath && !publicPages.length)
  );
  if (hasUploadedFile) {
    refs.push({
      kind: "file",
      index: -1,
      sourceTitle: source.title || "上传文件",
      summary: source.summary || "",
      typeLabel: source.type?.includes("+") ? "员工上传资料" : (source.type || "文件上传资料")
    });
  }
  publicPages.forEach((page, index) => {
    if (isHttpUrl(page.url)) {
      refs.push({
        kind: "url",
        index,
        sourceTitle: page.title || page.url || "网页来源 " + (index + 1),
        summary: page.searchSummary || page.searchSnippet || "",
        typeLabel: "互联网检索资料"
      });
    }
  });
  if (!refs.length && isHttpUrl(source.path)) {
    refs.push({
      kind: "url",
      index: -1,
      sourceTitle: source.title || source.path,
      summary: source.summary || "",
      typeLabel: "互联网检索资料"
    });
  }
  return refs;
}

function formatFeishuSourceList(entry, rows) {
  if (!rows.length) return "「" + entry.title + "」暂无引用来源。";
  return [
    "「" + entry.title + "」当前引用来源：",
    ...rows.map((row) => {
      const summary = row.summary ? "\n  " + truncateText(row.summary, 90) : "";
      return row.no + ". " + row.title + "\n  类型：" + row.typeLabel + summary;
    }),
    "\n要删除某个来源，回复「/source delete S1」。"
  ].join("\n");
}

function formatFeishuSourceNo(index) {
  const value = Number(index);
  return Number.isFinite(value) && value > 0 ? "S" + value : "该来源";
}

function formatFeishuRefDetail(entry, row) {
  const source = row?.source || {};
  const sourceName = stripMarkdownForFeishu(row?.title || source.title || row?.no || "引用来源");
  const lines = [
    "【Wiki机器人 · 引用】",
    "",
    `/ref ${row.no}：${sourceName}`
  ];
  const filename = sourceFilenameForFeishuRef(source, row.ref);
  const url = sourceUrlForFeishuRef(source, row.ref);
  if (filename) lines.push(`文件名：${filename}`);
  if (url) lines.push(`URL：${url}`);
  const quote = sourceQuoteForFeishuRef(source, row);
  if (quote) {
    lines.push("", "引用内容：", quote);
  }
  lines.push("", `公司：${entry?.title || "当前公司"}`);
  return lines.join("\n");
}

function sourceFilenameForFeishuRef(source, ref) {
  if (!source || ref?.kind === "url") return "";
  const uploadedFile = source.uploadedFile || {};
  return stripMarkdownForFeishu(
    uploadedFile.filename
    || uploadedFile.name
    || source.filename
    || source.fileName
    || basenameFromPath(source.originalPath)
    || basenameFromPath(source.archivePath)
    || (isHttpUrl(source.path) ? "" : basenameFromPath(source.path))
    || source.title
    || ""
  );
}

function sourceUrlForFeishuRef(source, ref) {
  if (!source) return "";
  if (ref?.kind === "url" && Number.isInteger(ref.index) && ref.index >= 0) {
    return String(source.publicPages?.[ref.index]?.url || "").trim();
  }
  if (ref?.kind === "url" && isHttpUrl(source.path)) return String(source.path || "").trim();
  if (isHttpUrl(source.url)) return String(source.url || "").trim();
  if (isHttpUrl(source.path)) return String(source.path || "").trim();
  return "";
}

function sourceQuoteForFeishuRef(source, row) {
  const ref = row?.ref || {};
  const page = ref.kind === "url" && Number.isInteger(ref.index) && ref.index >= 0
    ? source.publicPages?.[ref.index]
    : null;
  const candidates = [
    ref.quote,
    ref.text,
    ref.excerpt,
    page?.quote,
    page?.searchSummary,
    page?.searchSnippet,
    page?.summary,
    source.uploadedFile?.summary,
    row?.summary,
    source.summary,
    source.excerpt
  ];
  const text = candidates.find((item) => String(item || "").trim());
  return cleanFeishuRefExcerpt(text);
}

function cleanFeishuRefExcerpt(text) {
  const value = stripMarkdownForFeishu(text)
    .replace(/\s+/g, " ")
    .trim();
  return truncateText(value, 700);
}

function basenameFromPath(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const normalized = text.split(/[?#]/)[0].replace(/\\/g, "/");
  const name = normalized.split("/").filter(Boolean).pop() || "";
  return decodeURIComponentSafe(name);
}

function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(String(value || ""));
  } catch {
    return String(value || "");
  }
}

function truncateText(text, maxLength) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > maxLength ? value.slice(0, maxLength) + "..." : value;
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ""));
}

function stripMarkdownForFeishu(text) {
  return String(text || "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+\n/g, "\n")
    .trim();
}

module.exports = {
  buildFeishuSourceRows,
  citationRefsForFeishuSource,
  formatFeishuSourceList,
  formatFeishuSourceNo,
  formatFeishuRefDetail
};
