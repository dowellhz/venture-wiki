function formatRagContext({ title, companyName, originalLength, totalChunks, selected }) {
  const header = [
    "以下资料来自大文件 RAG 召回，不是全文顺序截断。",
    `文件名：${title || "未命名资料"}`,
    companyName ? `指定公司：${companyName}` : "",
    `原始清洗正文长度：${originalLength}；切块数：${totalChunks}；召回块数：${selected.length}`,
    "可信度仍按来源分组执行：上传资料最高，现有条目第二，互联网公开资料最低。"
  ].filter(Boolean).join("\n");
  const body = selected.map((chunk, index) => [
    `【RAG-${index + 1}｜${chunk.id}｜priority=${chunk.priority}｜score=${chunk.score}】`,
    chunk.text
  ].join("\n")).join("\n\n");
  return `${header}\n\n${body}`;
}

module.exports = { formatRagContext };
