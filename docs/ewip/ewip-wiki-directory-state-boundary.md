---
Author: "@codex"
Created: 2026-07-07
Updated: 2026-07-07
Status: Draft
---

# EWIP: Wiki Directory State Boundary

## 动机

Wiki 目录页的后端状态边界和前端异步渲染链路都处在迁移期：

- 后端仍有 `stateFallbackFiles` baseline，说明部分主链路还可能通过 full-state fallback 读取或写入兼容快照。
- 前端目录页已经按 MVVM 拆分，但栏目切换、分页、缓存、远程 hydration 和补渲染之间缺少统一状态机，容易出现旧栏目内容残留、二次 loading 和 stale response 覆盖当前页面。

近期线上问题就是这个组合风险的表现：点击“公司/人物/行业/速递”时 URL 和 active chip 已变化，但内容 DOM 仍短暂停在上一栏目。

## 方案

### 后端状态边界

1. 将 `tests/architecture-boundaries.baseline.json` 中的 `stateFallbackFiles` 视为退出清单，而不是允许长期增长的白名单。
2. 为每个 fallback 文件补 `stateFallbackExitPlan`，记录所属域、当前原因和迁移方向。
3. 正常业务请求逐步迁移到 focused store / repository / query service：
   - Wiki directory：summary、counts、paged entries、category routes。
   - Entry detail：详情、来源、版本、引用、图谱 hydration。
   - Search：全文和向量结果 hydration。
   - Wiki lint/admin status：lint status、finding、remediation config。
4. full-state fallback 最终只保留在迁移、灾备和显式 local file mode。

### 前端目录状态机

1. 扩展 `frontend/company-directory-route-service.js`，集中管理 route request key 和状态：
   - `idle`
   - `routing`
   - `loading`
   - `ready`
   - `error`
   - `stale`
2. `frontend/company-directory-page-data-service.js` 暴露同步 cache peek：
   - `readCachedCompanyPageState()`
   - `readCachedTypePageState()`
3. `frontend/company-directory-page-controller.js` 按固定时序渲染：
   - 点击栏目后立即同步渲染当前栏目。
   - 有 cache 时渲染 cache，并将 route 标为 `stale`。
   - 无 cache 时渲染当前栏目 loading shell。
   - 远程响应回来后，只有当前 request key 可以更新 DOM。
   - stale response 直接丢弃，不触碰当前页面。

### Smoke 验证

新增 Playwright smoke 脚本，登录后从人物页依次点击：

`公司 -> 人物 -> 行业 -> 速递 -> 公司`

每次点击后采样 URL、active chip、`window.wikiDirectoryType` 和 `#entryDetail`，确保内容区已经切到当前栏目且没有进入后端未连接状态。

## 影响范围

- `frontend/company-directory-route-service.js`
- `frontend/company-directory-page-data-service.js`
- `frontend/company-directory-page-controller.js`
- `tests/company-directory-route-service.test.js`
- `tests/company-directory-page-data-service.test.js`
- `tests/company-directory-page-controller.test.js`
- `tests/architecture-boundaries.test.js`
- `tests/architecture-boundaries.baseline.json`
- `scripts/smoke-wiki-directory-tabs.mjs`

## 验收标准

- [ ] 正常目录切换不出现上一栏目正文残留。
- [ ] cache 命中时不闪 loading。
- [ ] stale response 不覆盖当前栏目。
- [ ] 新增 full-state fallback 文件必须同时补退出计划。
- [ ] `npm run check:syntax` 通过。
- [ ] `npm run lint` 通过。
- [ ] `npm test` 通过。
- [ ] Playwright smoke 本地和线上可运行。

## Review 意见

- 当前 EWIP 先落地前端状态机和 fallback baseline 加严。
- 后端 fallback 的逐项迁移按该 EWIP 后续拆分提交推进；每移除一个 fallback 文件，同步缩小 baseline。
