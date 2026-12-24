---
Status: Done
Archived: 2026-07-03
ArchiveReason: Completed MVVM route refactor plan; retained for history.
---

# Wiki MVVM Route Refactor Plan

## 目标

统一 Wiki 页面路由状态，避免 controller 直接修改 `selectedEntryId`、`wikiDirectoryType`、`currentView` 等分散字段后造成右侧无响应、旧状态覆盖新渲染或局部刷新失效。

## 当前问题

- Wiki 右侧有三类状态：目录、条目、搜索，但代码没有显式 `mode`。
- `appViewModel` 管路由字段，部分 controller 仍直接写单个字段。
- 搜索状态在 `GlobalSearchController`，路由状态在 `appViewModel`，此前已导致 Enter 后右侧无反应。
- 目录分页和条目打开做了局部刷新，但入口分散，后续容易漏同步 URL 或漏清旧状态。

## 重构原则

- 所有 Wiki 跳转必须通过 `appViewModel` 的 route selector。
- controller 不直接写 `selectedEntryId`、`wikiDirectoryType` 这类路由字段。
- 局部刷新只能在 route selector 之后执行。
- 每一步都补单测，提交后再进入下一步。

## 阶段计划

### 阶段一：统一 Wiki route selector

状态：已完成

- 在 `appViewModel` 增加 `selectWikiSearchRoute()`。
- 在 `appViewModel` 增加 `selectPublishedEntryRoute(entryId, fallbackType)`，封装条目跳转的完整状态清理。
- 用 selector 替换 `app.js` 中临时的 `selectSearchRoute()`。

测试：

- 搜索 route 清空条目、目录层级、分页、图谱筛选。
- 条目 route 清空目录层级、分页、图谱筛选，并重置来源 tab。

### 阶段二：替换直接路由写入

状态：已完成

- `review-action-controller.js` 不再直接 `setSelectedEntryId()` / `setWikiDirectoryType()`。
- `entry-action-controller.js` 中成功创建、提升人物、删除后跳转统一走 selector。
- `ingest-action-controller.js` 已检查：已有条目跳转走 `selectEntryRoute`，后台完成跳转走 `selectCompletedEntryRoute`，不做额外扩大改动。

测试：

- 草稿发布后调用统一条目 route。
- 已发布条目跳转不保留旧目录分页。
- 入库完成打开条目时 URL 和右侧状态一致。

### 阶段三：收敛右侧渲染入口

状态：已完成

- 保留 `renderWikiEntryRoute()`、`renderWikiDirectoryPageRoute()` 作为局部渲染入口。
- 明确入口只做渲染，不修改 route state。
- `GlobalSearchController` 只提交搜索状态和调用 route selector，不直接决定 app route 字段。
- 升级 `GlobalSearchView` 为向量搜索结果界面，复用 `/api/search` 返回的 `mode`、`score`、`sourceTitle`、`snippet`。（已完成）
- `entry-edit-controller.js` 保存编辑后通过统一条目 route 保持右侧状态一致。
- `person-enrichment-actions.js` 人物补全和事实审核后通过统一条目 route 回到人物详情。
- `entry-version-controller.js` 版本恢复后通过统一条目 route 重新打开条目版本面板。

测试：

- 搜索 Enter 先渲染 pending，再渲染结果。
- 向量搜索结果显示检索模式、命中分数、来源和片段。
- 搜索结果点击条目清掉搜索状态并进入条目 route。
- 目录分页不触发 shell render。
- 编辑、人物补全、版本恢复不直接写 route 字段。

### 阶段四：回归和部署

状态：已完成

- 跑 route/controller 专项测试。
- 跑 `npm run check:syntax`。
- 必要时跑 `npm test`。
- 提交并部署。

回归结果：

- `node --test tests/entry-edit-controller.test.js tests/person-frontend-modules.test.js tests/entry-action-controller.test.js tests/review-action-controller.test.js tests/app-view-model.test.js tests/global-search-controller.test.js tests/global-search-view.test.js tests/app-actions-controller.test.js`：26 个测试通过。
- `npm run check`：语法检查 361 个 JS 文件，全量 840 个测试通过。

验收：

- 搜索 Enter 右侧必有反馈。
- 公司列表翻页和点击条目没有全局刷新感。
- 从 review/ingest 跳转 wiki 不保留旧搜索/目录状态。
