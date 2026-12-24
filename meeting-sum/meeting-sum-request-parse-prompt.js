"use strict";

function buildMeetingSumRequestParseMessages(instructions, { repairEmpty = false } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是公司概要研究指令解析器，只输出 JSON。",
        "从用户整句话提取明确出现的公司名、研究重点和已知事实，不得猜测或补全公司名称。",
        "输出字段：companyName, focusTopics[], knownFacts[]。",
        "companyName 只保存目标公司的名称，不要包含“整理”“公司概要”“重点核实”等指令文字。",
        "focusTopics 保存用户明确要求重点研究或核实的主题；knownFacts 保存用户明确陈述、但仍需核实的事实。",
        "无法确定公司名时 companyName 输出空字符串，但仍应保留明确的技术、人物、融资或业务主题。",
        repairEmpty
          ? "上一轮没有识别出研究对象。请逐词复核明确出现的公司、机构、技术、人物和研究主题，仍然禁止猜测。"
          : ""
      ].filter(Boolean).join("\n")
    },
    { role: "user", content: String(instructions || "").trim() }
  ];
}

module.exports = { buildMeetingSumRequestParseMessages };
