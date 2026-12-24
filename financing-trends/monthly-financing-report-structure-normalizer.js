"use strict";

function placeKnownBiasesUnderRisks(report = "") {
  const lines = String(report || "").trim().split("\n");
  if (!lines.some((line) => line.trim())) return "";

  const sampleRange = findTopLevelSection(lines, "样本口径与偏差");
  const riskRange = findTopLevelSection(lines, "风险与待核验信息");
  if (!sampleRange || !riskRange) return lines.join("\n");

  const biasRange = findSubsection(lines, sampleRange, "已知偏差");
  if (!biasRange) return lines.join("\n");

  const biasLines = trimBlankLines(lines.slice(biasRange.start, biasRange.end));
  const withoutEarlyBias = removeRangeAndAdjacentBlankLines(lines, biasRange);
  const updatedRiskRange = findTopLevelSection(withoutEarlyBias, "风险与待核验信息");
  if (!updatedRiskRange) return withoutEarlyBias.join("\n");
  if (findSubsection(withoutEarlyBias, updatedRiskRange, "已知偏差")) {
    return withoutEarlyBias.join("\n");
  }

  const insertionIndex = trimSectionEnd(withoutEarlyBias, updatedRiskRange.end);
  withoutEarlyBias.splice(insertionIndex, 0, "", ...biasLines);
  return withoutEarlyBias.join("\n");
}

function findTopLevelSection(lines, title) {
  const start = lines.findIndex((line) => {
    const heading = parseHeading(line);
    return heading?.level === 1 && heading.title === title;
  });
  if (start < 0) return null;
  const next = lines.findIndex((line, index) => index > start && parseHeading(line)?.level === 1);
  return { start, end: next < 0 ? lines.length : next };
}

function findSubsection(lines, section, title) {
  for (let index = section.start + 1; index < section.end; index += 1) {
    const heading = parseHeading(lines[index]);
    if (!heading || heading.level < 2 || heading.title !== title) continue;
    let end = index + 1;
    while (end < section.end) {
      const nextHeading = parseHeading(lines[end]);
      if (nextHeading && nextHeading.level <= heading.level) break;
      end += 1;
    }
    return { start: index, end };
  }
  return null;
}

function parseHeading(line = "") {
  const match = String(line).match(/^(#{1,6})\s+(.*?)\s*$/u);
  return match ? { level: match[1].length, title: match[2].trim() } : null;
}

function trimBlankLines(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start += 1;
  while (end > start && !lines[end - 1].trim()) end -= 1;
  return lines.slice(start, end);
}

function removeRangeAndAdjacentBlankLines(lines, range) {
  let start = range.start;
  let end = range.end;
  while (start > 0 && !lines[start - 1].trim()) start -= 1;
  while (end < lines.length && !lines[end].trim()) end += 1;
  const next = [...lines];
  next.splice(start, end - start, "");
  return next;
}

function trimSectionEnd(lines, end) {
  let index = end;
  while (index > 0 && !lines[index - 1].trim()) index -= 1;
  return index;
}

module.exports = { placeKnownBiasesUnderRisks };
