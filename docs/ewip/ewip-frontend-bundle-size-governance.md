---
Status: Reference
Updated: 2026-07-19
---

# EWIP: 前端 Bundle 体积治理

## 背景

`vendor/` 中的前端运行时代码包含生成 bundle 和第三方集成源码。生成 bundle 会被线上页面直接加载，但它们不是维护入口；源码入口仍在 `frontend/`、`entry/`、`shared/` 等目录。

当前主要问题是生成 bundle 未按生产模式压缩，`frontend-shell-bundle.js` 还会把 Markdown、TipTap 和图谱渲染 bundle 一并拼入，导致行数和体积偏大。

## 目标

- 生成物默认采用生产压缩输出。
- 为 shell bundle 生成可测试的元数据，记录脚本清单和体积。
- 建立 size budget，避免后续改动无意扩大首屏 bundle。
- 保持现有页面加载方式和业务行为不变。

## 非目标

- 本阶段不改前端模块加载架构。
- 本阶段不拆分 TipTap、Markdown 和图谱的按需加载。
- 本阶段不迁移到 Vite/Webpack。

## 阶段计划

1. 生产压缩与体积度量
   - `build:tiptap`、`build:markdown`、`build:research-graph` 使用 esbuild minify。
   - `build:shell` 对最终 shell bundle minify。
   - 生成 `frontend-shell-bundle.meta.json`，记录脚本清单、原始体积、输出体积和 gzip 体积。
   - 测试校验生成物清单和体积预算。

2. 按需加载重功能
   - 将 TipTap 编辑器、研究图谱、Markdown 报告渲染从首屏 shell 中拆出。
   - 只有进入编辑器、图谱或报告页面时再加载对应资源。
   - 为脚本加载失败提供可见错误状态。

3. 长期治理
   - 在发布检查中加入 bundle size 报告。
   - 对首屏 shell、编辑器、图谱分别维护预算。
   - 在 smoke 中覆盖关键页面的脚本加载和功能可用性。

## 验收标准

- `npm run build:frontend` 能生成所有前端 bundle。
- `frontend-shell-bundle.js` 是压缩输出。
- `frontend-shell-bundle.meta.json` 与 `frontend/frontend-shell-script-manifest.js` 保持一致。
- 测试能在 bundle 超预算时失败。

## 完成记录

- 2026-07-19：生产 bundle 已压缩并生成体积元数据。
- 2026-07-19：TipTap 编辑器和研究图谱从首屏 shell 移除，由
  `frontend/heavy-runtime-loader.js` 在对应 DOM 首次出现时加载。
- 加载失败会在对应功能区域显示错误，不会静默失效。
- Markdown 渲染器仍保留在首屏 shell。它承担公司、人物、行业、速递和法律正文的同步首屏格式化；
  在没有异步内容渲染边界前强行拆出会造成正文先显示降级版再跳变，因此不纳入本轮懒加载。
- `frontend-shell-bundle.meta.json` 同时记录 shell、TipTap 和研究图谱的独立体积与 gzip 预算。
