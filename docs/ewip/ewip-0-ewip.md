---
Author: "@codex"
Created: 2026-07-03
Updated: 2026-07-03
Status: Reference
---

# EWIP-0: Enterprise Wiki Improvement Proposal Process

## 动机

`docs/` 曾经堆积了大量 `*-plan.md` 文件，许多计划已经完成、过期或被新的 GitHub issue 取代，但文档本身没有统一状态、作者、创建时间和更新记录。新人无法判断哪个文档仍然有效，开发者也很难 review 大型改动的设计。

EWIP 的目标是把超过 1 天工作量、会影响多个模块或会改变架构边界的改动，从松散 plan 升级为可 review、可追踪、可归档的结构化提案。

## 方案

新增 `docs/ewip/` 目录保存结构化提案：

- `ewip-0-ewip.md` 定义 EWIP 机制本身。
- `ewip-template.md` 作为新提案模板。
- 后续提案使用 `ewip-N-short-title.md` 命名，其中 `N` 单调递增。

每个 EWIP 必须包含 YAML front matter：

```yaml
---
Author: "@username"
Created: 2026-07-03
Updated: 2026-07-03
Status: Draft
---
```

允许的 `Status`：

| Status | 含义 |
| --- | --- |
| Draft | 正在编写，尚未进入 review。 |
| Review | 设计已准备好，请求 review，但尚未实施。 |
| InProgress | review 后进入实施。 |
| Implemented | 已完成实现、验证和必要的文档更新。 |
| Abandoned | 明确放弃，必须记录原因。 |

## 适用范围

满足任一条件时应先写 EWIP：

- 预计超过 1 天工作量。
- 修改跨越 3 个以上领域目录。
- 改变持久化、状态机、依赖注入、搜索、入库、发布、审计、缓存、日志或权限边界。
- 引入新的架构模式、公共抽象或长期约束。

不需要 EWIP 的情况：

- 小型 bug fix。
- 单文件或少量文件的局部重构。
- 测试补充、注释修正、拼写和文档索引维护。

## 流程

1. 从 `ewip-template.md` 复制新提案。
2. 分配下一个编号并填写 front matter。
3. 写清楚动机、方案、影响范围、验收标准和 review 记录。
4. 将 `Status` 从 `Draft` 更新为 `Review`，等待 review。
5. Review 通过后更新为 `InProgress` 并开始实施。
6. 实施完成后更新验证证据和 `Status: Implemented`。
7. 放弃时更新为 `Status: Abandoned`，并写明原因和替代方案。

## 影响范围

- `docs/README.md` 将 `docs/ewip/` 作为大型改动提案入口。
- `AGENTS.md` 的工程流程规则指向本机制。
- 已归档的历史 plan 保留在 `docs/archive/`，不再作为新开发入口。

## 验收标准

- `docs/ewip/` 存在。
- `ewip-0-ewip.md` 定义 front matter、状态流转和适用范围。
- `ewip-template.md` 可直接复制为新提案。
- `docs/README.md` 指向 EWIP 目录。
- `AGENTS.md` 明确大型改动先写 EWIP。

## Review 意见

- @codex: EWIP 机制作为文档治理流程落地，当前状态标记为 Implemented。
