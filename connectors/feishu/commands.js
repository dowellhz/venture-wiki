const MEETING_RESEARCH_COMMAND_MAX_CHARS = 30000;

function parseSourceCommand(text) {
  const value = String(text || "").trim();
  if (!value || /\n/.test(value)) return null;
  const deleteMatch = value.match(/^(?:删除|删掉|移除|去掉)(?:引用)?(?:来源|源)?\s*(?:S)?\s*(\d{1,3})(?:\s*号)?$/i)
    || value.match(/^(?:删除|删掉|移除|去掉)(?:第\s*)?(\d{1,3})(?:\s*个)?(?:引用)?(?:来源|源)$/i);
  if (deleteMatch?.[1]) return { action: "delete", index: Number(deleteMatch[1]) };
  if (/^(?:来源|引用来源|列出来源|查看来源|消息来源|资料来源|溯源|审计)$/i.test(value)) return { action: "list" };
  if (/^(?:列出|查看|显示).*(?:来源|引用源|消息来源|资料来源)$/i.test(value)) return { action: "list" };
  return null;
}

function parseSourceSlashCommand(text) {
  const value = String(text || "").trim();
  const match = value.match(/^\/source(?:\s+(.*))?$/i);
  if (!match) return null;
  const arg = String(match[1] || "").trim();
  if (!arg || /^(?:list|ls|show|sources?)$/i.test(arg)) return { action: "list" };
  const deleteMatch = arg.match(/^(?:delete|del|remove|rm)\s+((?:S|C|R)?\d{1,3})$/i);
  if (!deleteMatch?.[1]) return { action: "invalid" };
  const index = Number(String(deleteMatch[1]).replace(/^[SCR]/i, ""));
  return { action: "delete", index: Number.isFinite(index) && index > 0 ? index : 0 };
}

function parseCompanySlashCommand(text, options = {}) {
  const value = String(text || "").trim();
  const match = value.match(/^\/com(?:\s+(.{1,80}))?$/i);
  if (!match) return null;
  const cleanCompanyName = typeof options.cleanCompanyName === "function" ? options.cleanCompanyName : defaultCleanCompanyName;
  const isGenericCompanyFieldText = typeof options.isGenericCompanyFieldText === "function"
    ? options.isGenericCompanyFieldText
    : () => false;
  const companyName = cleanCompanyName(match[1] || "");
  return companyName && !isGenericCompanyFieldText(companyName) ? { companyName } : null;
}

function parseRefSlashCommand(text) {
  const value = String(text || "").trim();
  const match = value.match(/^\/ref(?:\s+((?:S|C|R)?\d{1,3}))?$/i);
  if (!match) return null;
  const index = Number(String(match[1] || "").replace(/^[SCR]/i, ""));
  return { index: Number.isFinite(index) && index > 0 ? index : 0 };
}

function parseReportSlashCommand(text) {
  const value = String(text || "").trim();
  const match = value.match(/^\/(?:rep|report)(?:\s+(.{1,120}))?$/i);
  if (!match) return null;
  const arg = String(match[1] || "").trim();
  if (!arg) return { action: "help" };
  const createMatch = arg.match(/^(?:create|new|生成|创建|新建)\s+(.{1,100})$/i);
  if (createMatch?.[1]) return { action: "create", title: createMatch[1].trim() };
  const indexMatch = arg.match(/^(?:R)?([1-9]\d{0,2})$/i);
  if (indexMatch) return { action: "select", index: Number(indexMatch[1]) };
  return { action: "search", query: arg };
}

function parsePrepSlashCommand(text) {
  return parseMeetingResearchCommand(text, {
    commandName: "prep",
    action: "research",
    field: "prompt"
  });
}

function parseSumSlashCommand(text) {
  return parseMeetingResearchCommand(text, {
    commandName: "sum",
    action: "summarize",
    field: "instructions"
  });
}

function parseMeetingResearchCommand(text, { commandName, action, field }) {
  const value = String(text || "").trim();
  const match = value.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/u);
  if (!match || String(match[1] || "").toLowerCase() !== commandName) return null;
  const argument = String(match[2] || "").trim();
  if (!argument) return { action: "help", [field]: "" };
  if (argument.length > MEETING_RESEARCH_COMMAND_MAX_CHARS) {
    return {
      action: "invalid",
      reason: "too_long",
      maxChars: MEETING_RESEARCH_COMMAND_MAX_CHARS,
      [field]: ""
    };
  }
  return { action, [field]: argument };
}

function isSlashCommand(text) {
  return /^\/\S*(?:\s+[\s\S]*)?$/i.test(String(text || "").trim());
}

function isHelpCommand(text) {
  return /^\/(?:help|\?)(?:\s+[\s\S]*)?$/i.test(String(text || "").trim());
}

function formatFeishuHelpText() {
  return [
    "【Wiki问答】",
    "",
    "说明：以下示例中的「示例科技」及人物均为虚构。",
    "",
    "全局指令：",
    "/help 或 /?：查看帮助。",
    "/com 公司名：查看公司完整资料，并切换到该公司对话。",
    "/rep 或 /report 关键词：检索相关行业 report，并返回编号列表。",
    "/rep 或 /report 编号：发送对应 report 的 PDF，并切换到该 report 的问答。",
    "/rep create 报告名：创建行业 report，先选择报告类型，确认后生成。",
    "/prep 一句话：生成公司会前研究包。",
    "/sum 一句话：上传会议纪要 PDF，生成经公开资料核实的完整公司概要。",
    "/ref S1：查看当前公司某条引用的文件名、URL 和引用内容。",
    "/source：列出当前公司的引用来源。",
    "/source delete S1：删除当前公司某条引用来源。",
    "",
    "公司与问答：",
    "/com 公司名：切换或查询公司，例如「/com 示例科技」。",
    "公司名：直接查看完整公司资料，例如「示例科技」。",
    "公司名的详细介绍：查看完整公司资料，例如「示例科技的详细介绍」。",
    "选定公司后可直接追问，例如「CEO是谁」「主要股东有哪些」「最近融资是什么」。",
    "也可以问全局问题，例如「最近融资的公司有哪些」。",
    "",
    "行业 report：",
    "/rep 机器人行业 或 /report 机器人行业：检索相关行业 report。",
    "/rep 1 或 /report 1：发送最近检索列表中第 1 个 report 的 PDF，并切换到该 report 问答。",
    "/rep create 机器人行业：创建行业 report。",
    "",
    "会前研究：",
    "/prep 我要见示例科技，创始人是林晓，重点了解企业智能产品和商业模式。",
    "系统会研究公司、团队、行业、论文和近期动态，完成后发回带来源的简报。",
    "",
    "会后公司概要：",
    "/sum 请整理示例科技的完整公司概要，重点核实核心技术和融资历史。",
    "随后发送会议纪要 PDF；系统会补充互联网研究和关键数据核实，缺失信息保持为空。",
    "",
    "来源管理：",
    "/source：列出当前公司的引用来源。",
    "/ref S1：查看某条引用详情。",
    "/source delete S1：删除当前公司的某条引用来源。",
    "",
    "资料入库：",
    "发送附件或网址后，我会先询问是否入库到企业数据；确认后再询问企业名称。",
    "企业已存在会追加资料；不存在会再次确认是否创建新公司。"
  ].join("\n");
}

function defaultCleanCompanyName(value) {
  return String(value || "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[。.!！]$/, "")
    .trim();
}

module.exports = {
  MEETING_RESEARCH_COMMAND_MAX_CHARS,
  parseSourceCommand,
  parseSourceSlashCommand,
  parseCompanySlashCommand,
  parseRefSlashCommand,
  parseReportSlashCommand,
  parsePrepSlashCommand,
  parseSumSlashCommand,
  isSlashCommand,
  isHelpCommand,
  formatFeishuHelpText
};
