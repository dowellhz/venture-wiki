---
Author: "@codex"
Created: 2026-07-11
Updated: 2026-07-11
Status: Reference
---

# EWIP: Paper Rich Markdown Rendering

## 动机

论文解读报告开始承载更复杂的 Markdown 内容，包括数学公式、参考来源、技术分析、表格和论文元数据。当前实现只对部分 Markdown 做局部修补：参考来源已补过换行规范化，数学公式也已有保护器，但公式最终仍渲染为 `<code>` 源码，不能满足论文阅读场景。

这类问题反复出现的根因是缺少一条稳定的“富 Markdown 文档”处理链路：生成结果入库前没有统一标准化，前端没有真正的数学公式渲染引擎，也缺少以真实论文报告为样例的 DOM 级回归测试。

## 方案

本项目把论文报告作为富 Markdown 文档治理，按以下边界落地：

- 前端 Markdown 渲染：为 `frontend/markdown-document-renderer.js` 引入真实数学公式渲染能力，优先使用本地打包依赖，不使用 CDN。
- 公式标准化：在 Markdown 渲染前统一识别 `$$...$$`、`\[...\]`、`\(...\)` 和 `$...$`，避免公式被普通 Markdown 解析破坏。
- 报告标准化：复用并扩展 `report/industry-research-report-utils.js`，让参考来源、公式块和常见 ODR 输出问题在入库前被规范化。
- 回归样例：以 Absolute Zero 和 STaR 这类真实线上报告形态建立测试，验证最终 HTML 而不是只验证字符串。
- 历史修复：部署后扫描线上已发布 Markdown 报告，修复参考来源和公式块格式，并同步对象文件、数据库 preview/bytes。
- 验收 smoke：增加部署前或手工可运行检查，确认线上报告页没有裸露 `$$`、公式区域没有裸露 `\theta`/`\frac` 这类源码。

## 影响范围

- `frontend/markdown-math-renderer.js`
- `frontend/markdown-document-renderer.js`
- `vendor/markdown-document-renderer.js`
- `vendor/frontend-shell-bundle.js`
- `report/industry-research-report-utils.js`
- `industry-paper/` 论文解读报告生成链路
- `tests/` 中 Markdown 渲染、报告标准化、前端 bundle 和回归样例测试
- `package.json` / `package-lock.json`，如需引入公式渲染依赖
- 线上 `wiki_entries`、`wiki_industry_reports` 和对象存储中的历史 Markdown 报告

## 验收标准

- [x] Absolute Zero 的块公式 `$$J(\theta)...$$` 在最终 HTML 中渲染为公式节点，而不是 `<code>` 源码。
- [x] Absolute Zero 的行内公式 `$r^{solve}_e(y, y^*)$` 渲染为行内公式节点。
- [x] 普通美元金额和非公式 `$100` 不被误渲染。
- [x] STaR 的参考来源仍保持 Markdown 有序列表，不回退成普通段落。
- [x] 前端 bundle 重新生成且通过大小预算。
- [x] `npm run check:syntax`、`npm run lint`、`npm test` 通过。
- [x] 线上部署后，历史 Absolute Zero 报告完成修复并通过 DOM 或 HTML 检查。

## 验证记录

- 2026-07-11: `npm run check:syntax` 通过，检查 1687 个 JavaScript 文件。
- 2026-07-11: `npm run lint` 通过，检查 1708 个 tracked 源文件。
- 2026-07-11: `npm test` 通过，2440/2440。
- 2026-07-11: 部署到 `enterprise-wiki.service`，公网 `/api/health` 返回 ok。
- 2026-07-11: 线上 Absolute Zero 报告渲染检查通过：`blockMathCount=1`，`inlineMathCount=2`，无裸 `$$`，无裸 LaTeX 命令，无 `<code>` 回退。
- 2026-07-11: 线上全量含公式 Markdown 报告扫描通过：命中 2 篇，失败 0 篇。

## Review 意见

- @codex: 用户已明确要求“指定一个项目，逐步开发完成”，本 EWIP 进入 InProgress，按可测试、可部署、可回滚的顺序执行。
