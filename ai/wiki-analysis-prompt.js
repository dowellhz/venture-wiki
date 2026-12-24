const { buildWikiAnalysisSystemPrompt } = require("./prompts/wiki-analysis-system-prompt.js");

function buildDeepSeekSystemPrompt(options = {}) {
  return buildWikiAnalysisSystemPrompt(options)[0].content;
}

module.exports = { buildDeepSeekSystemPrompt };
