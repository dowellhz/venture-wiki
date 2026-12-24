const {
  TITLE_TO_KEY,
  COMPANY_INTRO_HEADING_SOURCE,
  BASIC_INFO_LABEL_SOURCE
} = require("./company-intro-schema-definition.js");
const {
  cleanBasicInfoFieldValue,
  normalizeBasicInfoLabel
} = require("./company-intro-basic-info.js");
const {
  looksLikeFinancingRound,
  parseFinancingRound
} = require("./company-intro-financing.js");
const { parseProgressSubsectionLine } = require("./company-intro-progress.js");
const { cleanValue } = require("./company-intro-text-utils.js");

function parseCompanyIntroText(text) {
  const lines = normalizeCompanyIntroTemplateText(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const data = {};
  let current = null;
  for (const line of lines) {
    const heading = line.match(new RegExp(`^\\d{1,2}\\.\\s*(${COMPANY_INTRO_HEADING_SOURCE})(?:(?:[:：]|\\s+)(.*))?$`));
    if (heading) {
      current = TITLE_TO_KEY[heading[1]];
      data[current] = data[current] || {};
      if (heading[2]) appendCompanyIntroLine(data, current, heading[2]);
      continue;
    }
    if (!current) continue;
    appendCompanyIntroLine(data, current, line);
  }
  return data;
}

function normalizeCompanyIntroTemplateText(text) {
  return String(text || "")
    .replace(new RegExp("([。！？!?；;）)])(?=\\s*\\d{1,2}\\.\\s*(?:" + COMPANY_INTRO_HEADING_SOURCE + ")[:：]?)", "g"), "$1\n")
    .replace(new RegExp("\\s+(?=\\d{1,2}\\.\\s*(?:" + COMPANY_INTRO_HEADING_SOURCE + ")[:：]?)", "g"), "\n");
}

function appendCompanyIntroLine(data, current, line) {
  if (!current) return;
  data[current] = data[current] || {};
  const value = cleanValue(line);
  if (!value) return;
  if (current === "progress") {
    const progressHeading = parseProgressSubsectionLine(value);
    if (progressHeading) {
      data[current][progressHeading.key] = [data[current][progressHeading.key], progressHeading.content].filter(Boolean).join(" ");
      return;
    }
  }
  if (current === "basicInfo" && /[:：]/.test(value)) {
    appendBasicInfoFields(data[current], value);
    return;
  }
  if (current === "financing" && looksLikeFinancingRound(value)) {
    data[current].rounds = data[current].rounds || [];
    data[current].rounds.push(parseFinancingRound(value));
    return;
  }
  data[current].content = [data[current].content, value].filter(Boolean).join("\n");
}

function appendBasicInfoFields(target, line) {
  const pattern = new RegExp(`(${BASIC_INFO_LABEL_SOURCE})[:：]`, "g");
  const matches = Array.from(String(line || "").matchAll(pattern));
  if (!matches.length) {
    const [rawLabel, ...rest] = String(line || "").split(/[:：]/);
    const label = normalizeBasicInfoLabel(rawLabel);
    const value = cleanBasicInfoFieldValue(label, rest.join("："));
    if (label && value) target[label] = value;
    return;
  }
  matches.forEach((match, index) => {
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : line.length;
    const label = normalizeBasicInfoLabel(match[1]);
    const value = cleanBasicInfoFieldValue(label, line.slice(start, end).replace(/[；;。]\s*$/, ""));
    if (label && value) target[label] = value;
  });
}

module.exports = {
  parseCompanyIntroText,
  normalizeCompanyIntroTemplateText
};
