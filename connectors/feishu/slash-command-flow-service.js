const {
  formatFeishuHelpText,
  isHelpCommand,
  isSlashCommand,
  parseCompanySlashCommand,
  parseRefSlashCommand,
  parseReportSlashCommand,
  parsePrepSlashCommand,
  parseSumSlashCommand,
  parseSourceSlashCommand
} = require("./commands.js");
const { cleanCompanyName, isGenericCompanyFieldText } = require("./text-utils.js");

function createFeishuSlashCommandFlowService({
  audit,
  handleCompanyIntroQuery,
  handleRefSlashCommand,
  handleReportSlashCommand,
  handleResearchSlashCommand,
  handleMeetingSumSlashCommand,
  handleSourceCommand,
  sendFeishuTextMessage
}) {
  async function handleGlobalSlashCommand({ event, config, transport }) {
    if (!isSlashCommand(event.text)) return null;
    const companyCommand = parseCompanySlashCommand(event.text, { cleanCompanyName, isGenericCompanyFieldText });
    if (companyCommand) {
      return handleCompanyIntroQuery({ event, config, transport, companyName: companyCommand.companyName });
    }
    const reportCommand = parseReportSlashCommand(event.text);
    if (reportCommand) {
      return handleReportSlashCommand({ event, config, transport, command: reportCommand });
    }
    const prepCommand = parsePrepSlashCommand(event.text);
    if (prepCommand) {
      return handleResearchSlashCommand({ event, config, transport, command: prepCommand });
    }
    const sumCommand = parseSumSlashCommand(event.text);
    if (sumCommand) {
      return handleMeetingSumSlashCommand({ event, config, transport, command: sumCommand });
    }
    const refCommand = parseRefSlashCommand(event.text);
    if (refCommand) {
      return handleRefSlashCommand({ event, config, transport, command: refCommand });
    }
    const sourceCommand = parseSourceSlashCommand(event.text);
    if (sourceCommand) {
      return handleSourceCommand({ event, config, transport, command: sourceCommand, slash: true });
    }
    const commandText = String(event.text || "").trim();
    const commandPreview = commandText.length > 160
      ? `${commandText.slice(0, 160)}…`
      : commandText;
    const text = isHelpCommand(event.text)
      ? formatFeishuHelpText()
      : `【Wiki问答】\n\n指令错误：${commandPreview}\n\n发送 /help 查看可用指令。`;
    const sent = await sendFeishuTextMessage({ event, config, text });
    await audit.record(isHelpCommand(event.text) ? "connector.feishu.help" : "connector.feishu.unknown_command", {
      actor: event.senderName || event.senderId || "飞书",
      messageId: event.messageId,
      transport,
      command: commandText.slice(0, 1000),
      replied: sent.ok
    });
    return { ok: true, command: true, help: isHelpCommand(event.text), replied: sent.ok, error: sent.error || "" };
  }

  return { handleGlobalSlashCommand };
}

module.exports = { createFeishuSlashCommandFlowService };
