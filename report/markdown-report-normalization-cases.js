"use strict";

const MARKDOWN_REPORT_NORMALIZATION_CASES = {
  absoluteZero: {
    title: "Absolute Zero",
    markdown: [
      "# 摘要",
      "Absolute Zero 报告包含紧贴正文的公式。$$J(\\theta) := \\max_\\theta \\mathbb{E}[r]$$后续说明。",
      "",
      "# 参考来源",
      "[1] arXiv: https://arxiv.org/abs/2505.03335"
    ].join("\n")
  },
  star: {
    title: "STaR",
    markdown: [
      "# 摘要",
      "STaR 报告参考来源被压缩在一行。",
      "",
      "# 参考来源",
      "[1] arXiv: https://arxiv.org/abs/2203.14465 [2] GitHub: https://github.com/ezelikman/STaR"
    ].join("\n")
  },
  nvidiaCosmos: {
    title: "NVIDIA Cosmos",
    markdown: [
      "# 摘要",
      "NVIDIA Cosmos 报告包含 LaTeX 块。\\[\\frac{1}{N}\\sum_i r_i\\]结束。",
      "",
      "# 参考来源",
      "1. NVIDIA Cosmos - https://www.nvidia.com/en-us/ai/cosmos/"
    ].join("\n")
  },
  plainIndustryReport: {
    title: "普通行业报告",
    markdown: [
      "# 摘要",
      "普通行业报告没有公式。",
      "",
      "# 参考来源",
      "1. 行业报告 - https://example.com/report"
    ].join("\n")
  },
  pendingReferences: {
    title: "待核验参考",
    markdown: [
      "# 摘要",
      "参考材料没有 URL。",
      "",
      "# 待核验参考",
      "[1] Wohlers Report 2025 [2] 产业访谈纪要"
    ].join("\n")
  }
};

module.exports = {
  MARKDOWN_REPORT_NORMALIZATION_CASES
};
