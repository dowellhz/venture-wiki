"use strict";

function buildValidPaperReport() {
  return [
    "# 30秒结论",
    "论文类型：实证机器学习",
    "论文原文事实：该论文在第 1 页 Page 1 提出一种兼顾效率和泛化的方法。系统推断：证据强度取决于基线、消融和外部复现。",
    "# 研究问题与现有缺口",
    "论文原文事实：现有方法难以同时兼顾输入处理效率和泛化能力，作者试图缩小这一缺口。",
    "# 核心机制与工作流程",
    [
      "## 核心概念",
      "论文原文事实：系统架构包含输入编码模块、核心推理模块和输出解码组件，模块边界清晰。",
      "## 工作链路",
      "论文原文事实：训练流程先读取输入数据，再通过 pipeline 生成中间表示，最后输出结果。",
      "## 关键算法、公式或定理",
      "论文原文事实：算法通过目标函数 loss=L_task+λL_reg 优化，指标包括 accuracy 和 F1。",
      "## 理论到实现映射",
      "论文原文事实：目标函数对应训练模块，编码与解码组件对应运行时输入输出；系统推断：工程实现仍需关注 GPU 显存、延迟、吞吐、部署成本和未披露超参数。"
    ].join("\n\n"),
    "# 关键结论与成立条件",
    "| 结论 | 证据类型 | 成立条件 | 未覆盖范围 | 证据定位 |",
    "| --- | --- | --- | --- | --- |",
    "| 方法在论文数据集上提升效率 | 定量实验、消融/对照 | 使用论文给定数据和 baseline | 未覆盖跨域及生产环境 | Page 1 |",
    "# 证据强度与验证范围",
    "论文原文事实：实验设计有 baseline 对照和 ablation 消融，但样本仍需扩大。系统推断：这是论文内定量证据，不等于外部复现。",
    "# 局限、反例与未验证问题",
    "论文原文事实：跨域泛化和生产环境表现未覆盖。系统推断：可复现性、真实场景稳定性和失败样本仍需验证。",
    "# 工程、行业与商业化启发",
    "外部资料补充：https://example.com/source 显示该方向正在被产业关注。系统推断：当前处于实验室验证阶段，可能影响行业研发流程。",
    "# 影响力与引用情况",
    "外部资料补充：引用数：12，来源 OpenAlex。",
    "# 最终评价与跟踪建议",
    "系统推断：这是一个早期但有产业参考价值的信号，值得持续跟踪。",
    "# 参考来源",
    "1. 论文 PDF - https://example.com/paper.pdf",
    "2. OpenAlex - https://openalex.org/W123",
    "补充正文。".repeat(120)
  ].join("\n\n");
}

function buildPaperReportWithUnlinkedReferences() {
  return buildValidPaperReport()
    .replace("1. 论文 PDF - https://example.com/paper.pdf\n\n2. OpenAlex - https://openalex.org/W123", "Attention Is All You Need paper");
}

module.exports = { buildValidPaperReport, buildPaperReportWithUnlinkedReferences };
