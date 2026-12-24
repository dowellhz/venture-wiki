---
Status: Done
Archived: 2026-07-03
ArchiveReason: Completed frontend legacy file migration plan; retained for history.
---

# 前端旧文件迁移计划

> 日期：2026-06-28
> 目标：把仍散落在根目录的浏览器端旧文件迁入 `frontend/`，让根目录只保留应用入口、配置、文档和服务端入口。

## 迁移原则

- 每一步只迁移一组边界清晰的前端文件。
- 每一步更新 `index.html` 的 script 路径和相关测试路径。
- 每一步运行对应前端单测和 `npm run check:syntax`。
- 每一步测试通过后单独提交。
- 不迁移前后端共享工具，除非同步修正所有服务端读取路径。

## 本轮迁移范围

### 旧视图文件

- `admin-view.js` -> `frontend/admin-view.js`
- `sources-view.js` -> `frontend/sources-view.js`
- `status-view.js` -> `frontend/status-view.js`
- `qa-view.js` -> `frontend/qa-view.js`
- `pipeline-view.js` -> `frontend/pipeline-view.js`
- `review-view.js` -> `frontend/review-view.js`

### 前端客户端与格式化工具

- `api-client.js` -> `frontend/api-client.js`
- `ingest-client.js` -> `frontend/ingest-client.js`
- `state-client.js` -> `frontend/state-client.js`
- `formatters.js` -> `frontend/formatters.js`

说明：`formatters.js` 会同步修正测试和 `company/formatting/company-financial-section-structure.js` 的 VM 读取路径。

### 前端主入口与事件绑定

- `app-events.js` -> `frontend/app-events.js`
- `app.js` -> `frontend/app.js`

## 暂不迁移

- `date-utils.js`：当前被 `server.mjs`、`state-store.js`、`entry/*` 和脚本直接 `require`，属于前后端共享工具。后续应单独迁到 `shared/` 或 `utils/`，并分批改调用点。
- `index.html`、`styles.css`：暂时作为静态页面入口和全局样式留在根目录。

## 每步计划

### 第 1 步：迁移旧视图文件

测试：

- `tests/admin-view.test.js`
- `tests/status-view.test.js`
- `tests/qa-view.test.js`
- `npm run check:syntax`

提交：

- `Move legacy frontend views into frontend directory`

### 第 2 步：迁移前端客户端和格式化工具

测试：

- `tests/formatters.test.js`
- `tests/date-utils.test.js`
- `tests/entry-formatting-adapter.test.js`
- `tests/financial-data-service.test.js`
- `npm run check:syntax`

提交：

- `Move frontend client utilities into frontend directory`

### 第 3 步：迁移前端主入口和事件绑定

测试：

- `tests/app-events.test.js`
- `npm run check:syntax`

提交：

- `Move frontend app entry files into frontend directory`

## 完成标准

- 根目录不再有本轮范围内的前端旧文件。
- `index.html` 统一从 `frontend/` 加载这些文件。
- 相关测试直接覆盖新路径。
- `npm run check:syntax` 通过。

## 迁移记录

### 2026-06-28 第 1 步：旧视图文件

完成：

- `admin-view.js` 迁移到 `frontend/admin-view.js`。
- `sources-view.js` 迁移到 `frontend/sources-view.js`。
- `status-view.js` 迁移到 `frontend/status-view.js`。
- `qa-view.js` 迁移到 `frontend/qa-view.js`。
- `pipeline-view.js` 迁移到 `frontend/pipeline-view.js`。
- `review-view.js` 迁移到 `frontend/review-view.js`。
- `index.html` script 路径和相关测试路径已更新。

测试：

- `tests/admin-view.test.js`
- `tests/status-view.test.js`
- `tests/qa-view.test.js`
- `npm run check:syntax`

### 2026-06-28 第 2 步：前端客户端和格式化工具

完成：

- `api-client.js` 迁移到 `frontend/api-client.js`。
- `ingest-client.js` 迁移到 `frontend/ingest-client.js`。
- `state-client.js` 迁移到 `frontend/state-client.js`。
- `formatters.js` 迁移到 `frontend/formatters.js`。
- `index.html` script 路径已更新。
- `tests/formatters.test.js` 和 `company/formatting/company-financial-section-structure.js` 已改为读取新路径。

测试：

- `tests/formatters.test.js`
- `tests/date-utils.test.js`
- `tests/entry-formatting-adapter.test.js`
- `tests/financial-data-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 3 步：前端主入口和事件绑定

完成：

- `app-events.js` 迁移到 `frontend/app-events.js`。
- `app.js` 迁移到 `frontend/app.js`。
- `index.html` script 路径已更新。
- `tests/app-events.test.js` 已改为覆盖新路径。

测试：

- `tests/app-events.test.js`
- `npm run check:syntax`
