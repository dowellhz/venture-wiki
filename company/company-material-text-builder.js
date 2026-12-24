"use strict";

const UPLOAD_GROUP_LABEL = "--- 来源分组：上传资料正文（最高可信度；此行不是正文，不得写入条目）---";
const PUBLIC_GROUP_LABEL = "--- 来源分组：已确认主体的互联网公开资料（最低可信度；仅补充缺失信息；此行不是正文，不得写入条目）---";

function rebuildCompanyMaterialText({
  companyName = "",
  uploadedText = "",
  pages = []
} = {}) {
  const uploaded = cleanBlock(uploadedText);
  const publicText = buildAcceptedPublicPageText(pages);
  const text = [
    uploaded ? `${UPLOAD_GROUP_LABEL}\n${uploaded}` : "",
    publicText ? `${PUBLIC_GROUP_LABEL}\n${publicText}` : ""
  ].filter(Boolean).join("\n\n").trim();
  return {
    text: text || buildNoVerifiedSourceText(companyName),
    requireSourceVerification: !uploaded && !publicText
  };
}

function buildAcceptedPublicPageText(pages = []) {
  return (Array.isArray(pages) ? pages : [])
    .filter((page) => page?.entityRelevance?.decision === "accepted")
    .map((page) => {
      const body = cleanBlock(page.rawText || page.rawMarkdown || page.text || page.markdown);
      if (!body) return "";
      const title = cleanLine(page.title);
      return [title ? `# ${title}` : "", body].filter(Boolean).join("\n\n");
    })
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

function buildNoVerifiedSourceText(companyName = "") {
  const target = cleanLine(companyName) || "目标公司";
  return `公司名称：${target}\n\n公开资料的公司主体尚未可靠确认，当前不得据此生成或补全公司事实；请保留待核验草稿。`;
}

function cleanBlock(value) {
  return String(value || "").replace(/\r\n?/g, "\n").trim();
}

function cleanLine(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildAcceptedPublicPageText,
  buildNoVerifiedSourceText,
  rebuildCompanyMaterialText
};
