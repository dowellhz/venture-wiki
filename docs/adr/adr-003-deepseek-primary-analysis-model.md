---
Status: Reference
Decision: Accepted
Updated: 2026-07-19
---

# ADR-003：DeepSeek 是默认分析模型

## 背景

公司入库需要生成中文商业表述、结构化公司字段、融资表格和管理团队信息，并保守清理噪声材料。现有提示词和回归样本主要围绕 DeepSeek 风格的结构化 JSON 输出建立。

## 决策

默认材料分析路径使用 DeepSeek 兼容的 Chat Completions，并由 Runtime Config 集中管理模型配置。系统同时允许通过配置选择其他 OpenAI 兼容模型。

## 影响

提示词可以针对主要生产模型优化并建立稳定回归测试。代价是存在 Provider 偏好；替代模型必须通过配置、结构化输出契约和提示词适配器接入，不能直接修改入库业务逻辑。
