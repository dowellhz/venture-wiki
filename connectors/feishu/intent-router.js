function createFeishuIntentRouter({
  getPendingCreation,
  getPendingReportCreation,
  handleActiveGraph,
  handleCompanyCreationConfirmation,
  handleGlobalSlashCommand,
  handlePendingMeetingPrepReply = async () => null,
  handlePendingMeetingSumReply = async () => null,
  handlePendingMaterialCompanySelection,
  handlePendingReportCreationReply,
  handleSourceCommand,
  selectionHandler
} = {}) {
  async function handleConversationalMessage(event, config, transport) {
    const slashCommandResult = await handleGlobalSlashCommand({ event, config, transport });
    if (slashCommandResult) return slashCommandResult;
    const meetingSumResult = await handlePendingMeetingSumReply({ event, config, transport });
    if (meetingSumResult) return meetingSumResult;
    const meetingPrepResult = await handlePendingMeetingPrepReply({ event, config, transport });
    if (meetingPrepResult) return meetingPrepResult;
    if (getPendingCreation(event)) {
      const creationResult = await handleCompanyCreationConfirmation({ event, config, transport });
      if (creationResult) return creationResult;
    }
    if (getPendingReportCreation(event)) {
      const reportCreationResult = await handlePendingReportCreationReply({ event, config, transport });
      if (reportCreationResult) return reportCreationResult;
    }
    const pendingMaterialResult = await handlePendingMaterialCompanySelection({ event, config, transport });
    if (pendingMaterialResult) return pendingMaterialResult;
    const sourceCommandResult = await handleSourceCommand({ event, config, transport });
    if (sourceCommandResult) return sourceCommandResult;
    const selectionResult = await selectionHandler.handleSelectionReply({ event, config, transport });
    if (selectionResult) return selectionResult;
    return handleActiveGraph({ event, config, transport });
  }

  return {
    handleConversationalMessage
  };
}

module.exports = {
  createFeishuIntentRouter
};
