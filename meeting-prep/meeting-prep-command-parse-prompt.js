"use strict";

const { PURPOSES } = require("./meeting-prep-contract.js");

function buildMeetingPrepCommandParseMessages(prompt, { repairEmpty = false } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是会前商业研究指令解析器，只输出 JSON。",
        "从用户整句话提取明确陈述，不得猜测人物身份或公司事实。",
        "字段：companyName, attendeeNames[], focusTopics[], purpose, meetingAt, knownFacts[].",
        `purpose 只能是：${PURPOSES.join(", ")}。默认 intro。`,
        "knownFacts 保存用户明确陈述的事实，例如某人是创始人、公司基于某技术做某业务。",
        "公司名不是必填；无法确定时 companyName 输出空字符串，但仍应提取人物、主题和已知事实。",
        "只有用户没有提供任何可研究的公司、人物、技术、业务主题或事实时，所有相关字段才输出空值。",
        repairEmpty
          ? "上一轮解析漏掉了研究对象。请逐词复核输入中的明确人名、机构名、公司名和研究主题；不要因为公司名未知而丢弃人物或主题。"
          : ""
      ].filter(Boolean).join("\n")
    },
    { role: "user", content: String(prompt || "").trim() }
  ];
}

module.exports = { buildMeetingPrepCommandParseMessages };
