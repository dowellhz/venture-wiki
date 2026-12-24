---
Status: Reference
Updated: 2026-09-01
History: archive/frontend-performance-interaction-project.md
---

# 前端性能与交互架构

本文记录当前已经落地的前端性能边界。原始分阶段实施计划和当时的验收数字保存在[归档文档](archive/frontend-performance-interaction-project.md)中，不应再作为待开发任务来源。

## 当前实现

- 全局搜索只在用户明确提交时执行，普通输入不触发目录重绘。
- 公司、人物、行业和通用目录使用服务端分页；路由状态保留当前类型、筛选和页码。
- `/api/wiki-directory/summary` 提供目录数量和分类摘要。
- `/api/wiki-directory/entries` 及其 Postgres reader 只返回当前页所需的轻量字段。
- 公司目录从 `wiki_entry_directory_categories` 的轻量投影读取标题、阶段、主分类、排序键和列表摘要；翻页不得重新解析全部公司的 `wiki_entries.data`。
- 首屏 bootstrap 包含轻量目录摘要和公司第一页，不依赖浏览器扫描完整 Entry 集合。
- 点击条目后通过详情接口按需加载完整正文、来源、关系和版本。
- 公司详情中的来源、证据等重区块延迟渲染。
- QA、分页和其他高频交互优先做局部 DOM 替换，不重建整个页面。
- 公司分页缓存最多保留 8 个路由页、30 秒自动失效；当前页呈现后预取相邻页，缓存命中时不重复阻塞刷新。

## 代码边界

- `frontend/company-directory-page-controller.js`：目录路由与分页请求编排。
- `frontend/company-directory-page-data-service.js`：目录页数据规范化和缓存。
- `frontend/wiki-directory-view-model.js`：目录页面状态和派生数据。
- `routes/wiki-directory-routes.js`：目录摘要与分页 HTTP 契约。
- `storage/postgres/postgres-wiki-directory-access.js`：Postgres 目录读取边界。
- `storage/postgres/wiki-store/postgres-generic-directory-page-store.js`：非公司目录分页查询。

## 必须保持的规则

- 输入、选区和焦点事件不得隐式触发全局 `render()`。
- 翻页只替换列表、元信息和分页区域。
- 目录接口不得返回完整 `companyIntro`、长 `sections` 或来源正文。
- 搜索结果、目录页和条目详情使用独立的数据资源，不互相覆盖。
- 异步响应必须校验当前路由或请求 revision，避免旧响应覆盖新页面。
- Postgres 不可用时允许受控本地降级，但正式路径不得重新依赖全量 `state.entries`。
- 目录投影必须随 Entry 写入或分类重建在同一事务内更新；字段或分类算法变化时由版本化迁移回填，不在读取链路临时修复。

## 验证

- 2026-09-01：隔离 PostgreSQL 使用 10,002 条合成公司投影验证迁移、返回契约和深页查询；第 2 页热查询约 8 ms，第 667 页约 15 ms。

相关回归测试覆盖：

- 搜索提交语义；
- 公司、人物和行业分页；
- 目录路由刷新与 URL 恢复；
- bootstrap 轻量目录数据；
- 条目详情按需水合；
- QA 和来源区块局部渲染。

测试数量会持续变化，本文不记录容易过期的固定数量。当前命令以根目录 README 和 `package.json` 为准。
