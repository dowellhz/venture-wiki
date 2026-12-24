"use strict";

const INLINE_INSTRUCTION_MAX_CHARS = 120;

function formatResearchInstructionReceipt(value, {
  shortPrefix,
  longPrefix,
  maxInlineChars = INLINE_INSTRUCTION_MAX_CHARS
} = {}) {
  const instruction = String(value || "").trim();
  const charCount = Array.from(instruction).length;
  if (charCount > maxInlineChars) {
    return `${longPrefix || "已收到长文本要求"}（共 ${charCount} 字），内容已完整保留，不在此重复展示。`;
  }
  return `${shortPrefix || "已收到要求："}${instruction}`;
}

module.exports = {
  INLINE_INSTRUCTION_MAX_CHARS,
  formatResearchInstructionReceipt
};
