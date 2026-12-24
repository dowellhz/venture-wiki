"use strict";

const { MissingSourceRule } = require("./missing-source-rule.js");
const { SourceWithoutBodyRule } = require("./source-without-body-rule.js");
const { CompanyIntroSourceDumpRule } = require("./company-intro-source-dump-rule.js");
const { ThinCompanyIntroRule } = require("./thin-company-intro-rule.js");
const { ThinCeoProfileRule } = require("./thin-ceo-profile-rule.js");
const { CompanySectionLeadingCommaRule } = require("./company-section-leading-comma-rule.js");

function createDefaultLintRules() {
  return [
    new MissingSourceRule(),
    new SourceWithoutBodyRule(),
    new CompanyIntroSourceDumpRule(),
    new ThinCompanyIntroRule(),
    new ThinCeoProfileRule(),
    new CompanySectionLeadingCommaRule()
  ];
}

module.exports = {
  createDefaultLintRules
};
