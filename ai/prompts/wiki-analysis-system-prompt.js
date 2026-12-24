const { buildWikiAnalysisCompanyIntroPrompt } = require("./wiki-analysis-company-intro-prompt.js");
const { buildWikiAnalysisIntakePrompt } = require("./wiki-analysis-intake-prompt.js");
const { buildWikiAnalysisOutputPrompt } = require("./wiki-analysis-output-prompt.js");
const { buildWikiAnalysisSectionsPrompt } = require("./wiki-analysis-sections-prompt.js");

function buildWikiAnalysisSystemPrompt(options = {}) {
  return [{
    role: "system",
    content: [
      ...buildWikiAnalysisIntakePrompt(options),
      ...buildWikiAnalysisCompanyIntroPrompt(options),
      ...buildWikiAnalysisSectionsPrompt(options),
      ...buildWikiAnalysisOutputPrompt(options)
    ].map((message) => message.content).join("\n")
  }];
}

module.exports = { buildWikiAnalysisSystemPrompt };
